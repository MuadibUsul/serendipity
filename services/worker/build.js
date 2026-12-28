import { build } from "esbuild";

import { buildOptions } from "./build-options.js";

await build(buildOptions);
