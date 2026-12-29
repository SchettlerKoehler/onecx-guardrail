import * as nodeModule from 'node:module';
import * as path from 'node:path';

// Must be the first import of an entry point: later runs reuse the compiled code of the large
// dependencies. It is stored in the installed package, where a read-only directory only makes it
// ineffective. Node versions before 22.1 do not have it and just start slower.
(nodeModule as { enableCompileCache?: (directory: string) => void }).enableCompileCache?.(path.join(__dirname, '..', 'compile-cache'));
