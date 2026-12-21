import * as path from 'path';

// Resolves to <repo>/apps/api/uploads from both src/uploads and dist/uploads,
// regardless of process.cwd().
export const UPLOADS_DIR = path.join(__dirname, '..', '..', 'uploads');

// DI token for UploadFileStorageService so tests can inject a temp directory
// instead of writing into the repo tree.
export const UPLOADS_ROOT = 'UPLOADS_ROOT';
