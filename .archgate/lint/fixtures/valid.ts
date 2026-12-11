// Fixture: nothing below may be reported by the archgate oxlint plugin.
declare function createTool(config: object): unknown;

// oxlint-disable-next-line eslint/no-empty -- fixture exercising a reasoned disable
export const withReason = 1;

export const complete = createTool({ id: "t", inputSchema: {}, outputSchema: {} });
