/** Release gate: authenticated execution remains disabled until integration,
 * regression and broker compatibility checks are reviewed. Never enable by
 * URL parameter, client storage, or Admin Test Kit. */
export const SIGNAL_BROKER_EXECUTION_ENABLED:boolean=false;
