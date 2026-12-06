import { AppModule } from '../shared/shared.types.js';
import { accountModule } from './account/index.js';
import { authModule } from './auth/index.js';

export const mods: AppModule[] = [authModule, accountModule];
