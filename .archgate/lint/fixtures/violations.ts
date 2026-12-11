// Fixture: every construct below must be reported by the archgate oxlint plugin.
declare function createTool(config: object): unknown;
declare function createStep(config: object): unknown;

// oxlint-disable-next-line eslint/no-empty
export const noReason = 1;

/* oxlint-disable eslint/no-empty */
export const fileWide = 2;

export const missingOutput = createTool({ id: "t", inputSchema: {} });
export const missingBoth = createStep({ id: "s" });
