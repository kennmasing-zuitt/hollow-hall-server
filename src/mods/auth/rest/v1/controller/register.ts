import type { Response } from 'express';
import { authService } from '../../../service/index.js';
import { RegisterInput } from '../dto/auth.dto.js';
import { BodyRequest } from '../../../../../shared/types/http.types.js';

export const register = async (req: BodyRequest<RegisterInput>, res: Response) => {
    const { name, email, password } = req.validatedData as RegisterInput;

    await authService.register(name, email, password);

    res.status(201).json({ message: 'Registered! You can now log in.' });
};
