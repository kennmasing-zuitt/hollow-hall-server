import { usersService } from '../../users/service/index.js';

// Says whether an account with this email exists. The route limits how often it can be asked.
export const lookup = async (email: string): Promise<{ exists: boolean }> => ({
    exists: await usersService.existsByEmail(email),
});
