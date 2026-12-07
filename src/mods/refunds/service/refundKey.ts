// The idempotency key of one refund attempt: our payment reference and the attempt number. It is
// written in the same conditional write that counts the attempt, and the provider treats a repeat
// of the same key as the same refund. A retry is a new attempt and gets a new key.
export const refundKey = (paymentRef: string, attempt: number): string =>
    `refund-${paymentRef}-${attempt}`;

// The refund is never above what was taken. `captured` comes from paymentsService.capturedAmount:
// 0 means nothing was taken, null means the provider took an amount only it knows.
export const exceedsCaptured = (amountCentavos: number, captured: number | null): boolean =>
    captured === 0 || (captured !== null && amountCentavos > captured);
