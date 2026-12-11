/**
 * access controller
 */

import { factories } from '@strapi/strapi';
import _ from 'lodash';
import { Access, AccessTypes, Operation, User } from '../../../definitions';
import crypto from 'crypto';
import { AccessTokenTypes } from '../../../definitions/constants/AccessTokenType';
import { createCodeGuessGuard } from '../lib/code-guess-guard';
import { withOperationFilter } from '../lib/list-filter';
import { claimShortCode, createShortCode } from '../lib/short-code';
import { isShareAccessUsable, isShareLinkUsable } from '../lib/share-access';
import { disconnectShareSockets } from '../../../state/socketio';
const MINUTES_15 = 1000 * 60 * 15;

// Short codes are only 6 digits, so guessing must be slow: max 10 wrong codes per IP per minute,
// and max 100 wrong codes in total per 15 minutes.
const failedTokenLimiter = createCodeGuessGuard(
  { maxTries: 10, windowMs: 60 * 1000 },
  { maxTries: 100, windowMs: MINUTES_15 },
);

// there is no ctx.state.auth here, so the private fields are removed by hand
const sanitizeUser = (user) => {
  delete user.password;
  delete user.resetPasswordToken;
  delete user.confirmationToken;
  return user;
};

export default factories.createCoreController('api::access.access', ({ strapi }) => ({
  async refresh(ctx) {
    const { user } = ctx.state;
    const { id } = user;

    const { jwt } = strapi.plugins['users-permissions'].services;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { exp, iat, ...origToken } = await jwt.getToken(ctx);
    if (origToken.operationId && !(await isShareLinkUsable(strapi, origToken.accessId))) {
      return ctx.unauthorized('Access is not active anymore');
    }
    const token = jwt.issue({ ...origToken, id });

    ctx.send({
      jwt: token,
      user: await sanitizeUser(user),
    });
  },
  async token(ctx) {
    const { accessToken } = ctx.request.body;
    if (!accessToken) return ctx.badRequest('No access token provided');
    // only plain strings: an object like {"$ne": ""} would match any row in the filter below
    if (typeof accessToken !== 'string') return ctx.badRequest('Invalid access token');
    // only 6 digit codes can be guessed; wrong long links must not block the logins of others
    const isShortCode = accessToken.length < 32;
    if (isShortCode && failedTokenLimiter.isBlocked(ctx.ip)) {
      ctx.status = 429;
      return { error: { status: 429, message: 'Too many wrong codes, try again in a minute' } };
    }

    const { jwt } = strapi.plugins['users-permissions'].services;

    const accesses = (await strapi.documents('api::access.access').findMany({
      filters: { accessToken },
      populate: {
        operation: { fields: ['documentId'] },
        organization: { fields: ['documentId'] },
      },
      limit: 1,
    })) as Access[];
    const access = _.first(accesses);

    if (!access) {
      if (isShortCode) failedTokenLimiter.recordFailure(ctx.ip);
      return ctx.unauthorized('Invalid access token');
    }
    if (!isShareAccessUsable(access)) return ctx.unauthorized('Access is not active anymore');
    if (!access.operation) return ctx.unauthorized('Access has no operation assigned');
    if (!access.organization) return ctx.unauthorized('Access has no organization assigned');

    const accessUsers = (await strapi.documents('plugin::users-permissions.user').findMany({
      filters: { username: `operation_${access.type}` },
      limit: 1,
    })) as User[];
    const accessUser = _.first(accessUsers);

    if (!accessUser) return ctx.unauthorized(`Couldn't find the default access user for type ${access.type}`);

    //short time access tokens are single use: claim them before a login token is issued
    if (isShortCode) {
      const claimed = await claimShortCode(
        (params) => strapi.db.query('api::access.access').deleteMany(params),
        access.documentId,
        accessToken,
      );
      if (!claimed) return ctx.unauthorized('Invalid access token');
    }

    const token = jwt.issue({
      id: accessUser.id,
      operationId: access.operation.documentId,
      organizationId: access.organization.documentId,
      accessId: access.documentId,
      permission: access.type,
    });

    ctx.send({
      jwt: token,
      user: await sanitizeUser(accessUser),
    });
  },
  async generate(ctx) {
    const organization = ctx.state?.user?.organization || {};
    if (!organization.documentId) return ctx.forbidden('This action is forbidden, invalid context.');
    const { name, type, operationId, tokenType } = ctx.request.body;

    if (!type) return ctx.badRequest('You must define the "type" property');
    if (!Object.values(AccessTypes).includes(type))
      return ctx.badRequest('The "type" property has an invalid value. Allowed values are: [read, write]');

    if (!operationId) return ctx.badRequest('You must define the "operationId" property');
    const operations = (await strapi.documents('api::operation.operation').findMany({
      filters: {
        documentId: operationId,
        organization: {
          documentId: { $eq: organization.documentId },
        },
      },
      limit: 1,
    })) as Operation[];
    if (!operations.length)
      return ctx.badRequest(
        'The operation you provided does not exist or the operation does not match your account organization!',
      );
    const operation = _.first(operations);

    const accessToken =
      tokenType === AccessTokenTypes.LONG ?
        crypto.randomBytes(16).toString('hex')
      : createShortCode();

    const expiresOn = tokenType === AccessTokenTypes.LONG ? null : new Date(Date.now() + MINUTES_15);

    await strapi.documents('api::access.access').create({
      data: {
        active: true,
        name,
        type,
        accessToken,
        operation,
        expiresOn,
        organization,
      },
    });

    ctx.send({ accessToken });
  },
  async find(ctx) {
    if (ctx.query.operationId) {
      // AND with the filter from accessControl (organisation or share-token operation), never replace it
      ctx.query.filters = withOperationFilter(ctx.query.filters, ctx.query.operationId as string);
    }
    return await super.find(ctx);
  },
  async delete(ctx) {
    const { id } = ctx.params;
    const response = await super.delete(ctx);
    // a deleted share link must not keep its open live connections
    disconnectShareSockets(id);
    return response;
  },
}));
