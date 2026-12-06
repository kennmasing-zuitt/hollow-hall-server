import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { setPhotoStorage } from '../storage/index.js';
import { pngBytes, signedInClient, usePhotoDir } from './account.helpers.js';

usePhotoDir();
const firstName = 'SentinelFirstEbs57';
const lastName = 'SentinelLastEbs57';
const email = 'sentinel-profile-ebs57@example.com';
const mobile = '0917 555 7357';
const mobileStored = '+639175557357';
const city = 'SentinelCityEbs57';
const fileName = 'SentinelFileEbs57.png';
const bytesText = 'SENTINEL_PHOTO_BYTES_57';
const badMobile = 'SENTINEL-BAD-MOBILE-57';
const storageText = 'SENTINEL_STORAGE_TEXT_57';

// Release gate for the profile: names, mobile, city, the photo's file name and its bytes never
// reach the log, on the success, validation and failure paths.
describe('profile log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no profile field, file name or photo byte on read, update (200, 422), upload (200, 422, 500)', async () => {
        const { client } = await signedInClient({ email });
        const photo = { filename: fileName, contentType: 'image/png' };

        await client.get(ACCOUNT_URLS.profile).expect(200);
        await client
            .patch(ACCOUNT_URLS.profile)
            .send({ firstName, lastName, mobile, city })
            .expect(200);
        await client
            .patch(ACCOUNT_URLS.profile)
            .send({ firstName, lastName: '', mobile: badMobile, city, email })
            .expect(422);
        await client
            .post(ACCOUNT_URLS.profilePhoto)
            .attach('photo', Buffer.concat([pngBytes(), Buffer.from(bytesText)]), photo)
            .expect(200);
        await client
            .post(ACCOUNT_URLS.profilePhoto)
            .attach('photo', Buffer.from(bytesText), photo)
            .expect(422);
        setPhotoStorage({
            save: async () => {
                throw new Error(`ENOSPC ${storageText} ${fileName} ${firstName}`);
            },
            remove: async () => undefined,
        });
        await client
            .post(ACCOUNT_URLS.profilePhoto)
            .attach('photo', Buffer.concat([pngBytes(), Buffer.from(bytesText)]), photo)
            .expect(500);

        expect(logs.text()).toContain('Request finished');
        expect(logs.text()).toContain('Unhandled Error');
        expectNoSentinels(logs.text(), [
            firstName,
            lastName,
            email,
            mobile,
            mobileStored,
            city,
            fileName,
            bytesText,
            badMobile,
            storageText,
            client.sid ?? 'no-sid',
            client.token ?? 'no-token',
        ]);
    });
});
