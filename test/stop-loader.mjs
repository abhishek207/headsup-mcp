import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`
  export function resolve(specifier, context, next) {
    const render = specifier === "./speech.mjs" && process.env.HEADS_UP_TEST_RENDER;
    if (context.parentURL?.endsWith("/core.mjs") && (specifier === "./platform/index.mjs" || render))
      return next("./test/stop-player.mjs", context);
    return next(specifier, context);
  }
`));
