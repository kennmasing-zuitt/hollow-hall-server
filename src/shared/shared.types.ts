import type { Router } from 'express';
import type { ApiVersion } from '../core/config/api.js';

export type { ApiVersion };

export interface AppModule {
    name: string;
    basePath: string;
    routers: Partial<Record<ApiVersion, Router>>;
}
