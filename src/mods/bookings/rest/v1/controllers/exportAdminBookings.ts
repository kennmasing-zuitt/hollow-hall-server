import type { Request, Response } from 'express';
import { logger } from '../../../../../core/logger.js';
import { safeError } from '../../../../../core/logging/safeError.js';
import { bookingsService } from '../../../service/index.js';
import type { AdminBookingsFilterInput } from '../dto/adminBookingsQuery.dto.js';
import { bookingCsvRows, bookingsCsvFilename, csvHeader } from '../dto/bookingsCsv.js';

// Waits until the socket can take more data, or is gone
const drained = (res: Response): Promise<void> =>
    new Promise((resolve) => {
        const done = (): void => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
        };
        res.once('drain', done);
        res.once('close', done);
    });

// The export is every booking the list filters match, not a page. The count check runs before the
// first byte, so a set that is too big is a normal 422. Rows are written one by one from a
// database cursor. `max` is for tests; the service has the default bound.
export const createExportAdminBookings =
    (max?: number): ((req: Request, res: Response) => Promise<void>) =>
    async (req, res) => {
        const filter = req.validatedQuery as AdminBookingsFilterInput;
        const now = new Date();
        const { rows } = await bookingsService.exportAdmin(filter, max, now);
        res.status(200);
        res.set({
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${bookingsCsvFilename(now)}"`,
            'Cache-Control': 'no-store',
        });
        const write = async (chunk: string): Promise<void> => {
            if (!res.write(chunk)) await drained(res);
        };
        try {
            await write(csvHeader());
            for await (const booking of rows) {
                if (res.destroyed) break;
                await write(bookingCsvRows(booking));
            }
            res.end();
        } catch (err) {
            // The status line is sent already, so half a file cannot become a 500: log the cause
            // (no text of the error reaches the client) and close the connection.
            logger.error('Booking export stopped', { error: safeError(err) });
            res.destroy();
        } finally {
            await rows.close();
        }
    };

export const exportAdminBookings = createExportAdminBookings();
