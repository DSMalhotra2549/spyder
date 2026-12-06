// Bundled migrations (Vite `?raw` import). Scripts run under tsx use loadMigrationsFromDisk() instead.
import init from './001_init.sql?raw';
import scopeReset from './002_scope_reset.sql?raw';
import blocks from './003_blocks.sql?raw';
import tags from './004_tags.sql?raw';
import efficiency from './005_efficiency.sql?raw';
import merges from './006_merges.sql?raw';
import reflections from './007_reflections.sql?raw';
import appPaths from './008_app_paths.sql?raw';
import sleep from './013_sleep.sql?raw';
import nonprodWaste from './014_nonprod_waste.sql?raw';
import blockTasks from './015_block_tasks.sql?raw';
import indexes from './016_indexes.sql?raw';
import type { Migration } from '../migrate';

export const MIGRATIONS: Migration[] = [
  { version: 1, sql: init },
  { version: 2, sql: scopeReset },
  { version: 3, sql: blocks },
  { version: 4, sql: tags },
  { version: 5, sql: efficiency },
  { version: 6, sql: merges },
  { version: 7, sql: reflections },
  { version: 8, sql: appPaths },
  { version: 13, sql: sleep },
  { version: 14, sql: nonprodWaste },
  { version: 15, sql: blockTasks },
  { version: 16, sql: indexes },
];
