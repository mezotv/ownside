import type { Logger } from "./logger.js";

const parts =
  /^(?<type>\w+):\/\/(?<authority>[^/#]+)(?<path>\/[^#]*)?(?<fragment>#.*)?$/u;
const authorities =
  /^(?:.*@)?(?:[a-z\d\u00A1-\uFFFF.-]+|\[[a-f\d:]+\])(?::\d+)?$/u;
const paths = /^\/(?:[/\w\u00A1-\uFFFF\-.~]|%[a-f\d]{2})*$/iu;
const fragments = /^#(?:[/\w\u00A1-\uFFFF\-.~]|%[a-f\d]{2})+$/iu;

const normalizePath = (path: string) => path.replace(/\/+$/u, "") || "/";

/** The page itself, as Journey Optimizer names places that can show content. */
export const pageSurface = () =>
  `web://${location.host.toLowerCase()}${normalizePath(location.pathname)}`;
export const isPageSurface = (scope: string | undefined) =>
  Boolean(scope?.startsWith("web://") && !scope.includes("#"));

const problemOf = (surface: string) => {
  const {
    authority = "",
    fragment,
    path = "",
    type = "",
  } = parts.exec(surface)?.groups ?? {};
  if (!type) {
    return "Invalid surface: ";
  }
  if (!["web", "webapp"].includes(type.toLowerCase())) {
    return `Unsupported surface type ${type.toLowerCase()} in surface: `;
  }
  if (!authorities.test(authority.toLowerCase())) {
    return `Invalid authority ${authority.toLowerCase()} in surface: `;
  }
  if (!paths.test(normalizePath(path))) {
    return `Invalid path ${normalizePath(path)} in surface: `;
  }
  if (fragment && !fragments.test(fragment)) {
    return `Invalid fragment ${fragment} in surface: `;
  }
};

/** Complete, check and normalize the surfaces that a page asks for. */
export const normalizeSurfaces = (surfaces: string[], logger: Logger) =>
  surfaces.flatMap((surface) => {
    const full = surface.startsWith("#") ? pageSurface() + surface : surface;
    const problem = problemOf(full);
    if (problem) {
      logger.warn(problem + surface);
      return [];
    }
    const { authority, fragment, path, type } = parts.exec(full)?.groups ?? {};
    const place = `${type}://${authority}`.toLowerCase();
    return [`${place}${normalizePath(path ?? "")}${fragment ?? ""}`];
  });
