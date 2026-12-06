// Rules for the ticket lines of a hold or a booking (AGENTS section 4): 1 to 6 tickets in total
// across all tier lines, whole centavos. Used by the hold and booking schemas.
export const MIN_ORDER_QTY = 1;
export const MAX_ORDER_QTY = 6;

export interface PricedLine {
    qty: number;
    unitPriceCentavos: number;
}

export const sumQty = (items: readonly PricedLine[]): number =>
    items.reduce((total, line) => total + line.qty, 0);

export const sumCentavos = (items: readonly PricedLine[]): number =>
    items.reduce((total, line) => total + line.qty * line.unitPriceCentavos, 0);

// One plain-words problem per broken rule, as [field, message]. [] means the order is valid.
export function orderProblems(
    items: readonly PricedLine[],
    qty: number,
    totalCentavos: number,
): [string, string][] {
    const problems: [string, string][] = [];
    if (items.length < 1 || items.length > 5) problems.push(['items', 'Use 1 to 5 ticket lines.']);
    if (!Number.isInteger(qty) || qty < MIN_ORDER_QTY || qty > MAX_ORDER_QTY) {
        problems.push(['qty', `An order has ${MIN_ORDER_QTY} to ${MAX_ORDER_QTY} tickets.`]);
    } else if (qty !== sumQty(items)) {
        problems.push(['qty', 'qty must equal the tickets in all lines.']);
    }
    if (!Number.isSafeInteger(totalCentavos) || totalCentavos !== sumCentavos(items)) {
        problems.push(['totalCentavos', 'The total must be whole centavos and equal the lines.']);
    }
    return problems;
}
