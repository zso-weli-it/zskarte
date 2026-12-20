/**
 * map-snapshot controller
 */

import { factories } from '@strapi/strapi';

export default factories.createCoreController('api::map-snapshot.map-snapshot', () => ({
  async findOne(ctx) {
    //enable frontend caching as they never change
    const result = await super.findOne(ctx);
    // cache for 1 day, but only in the browser: a snapshot contains organization data
    ctx.res.setHeader('Cache-Control', 'private, max-age=86400');
    return result;
  },
}));
