/** API actions that only read. They never count as a save and are never refused for an old version. */
const READ_ONLY_ACTION=/^(status|preview|audit|backup|data-read|database-usage|order-email-preview|case-preview|restore-preview|catalog-preview)$|-(get|list|status|preview|summaries|versions|reviews|comments|notes|options|approvals|bootstrap|products|dashboard|today|impact|read-status)$/;
export const isReadOnlyAction=(action?:string)=>!!action&&READ_ONLY_ACTION.test(action);
