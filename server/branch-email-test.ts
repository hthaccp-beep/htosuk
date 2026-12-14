/** "Send test email" for a branch mailbox (owner, 14 Dec 2026): proves the saved settings work without emailing a supplier. */
export function branchTestEmail(branchName: string, address: string, now: Date) {
  const name = branchName.replace(/[\r\n<>"]/g, ' ').trim().slice(0, 80) || 'Branch';
  const when = now.toLocaleString('en-GB', {timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'});
  return {
    from: {name, address}, to: [address], replyTo: address,
    subject: `HTOS test email · ${name}`,
    text: `This is a test email from HTOS, sent on ${when}.\n\nIt was sent from the ${name} mailbox to itself. If you can read it, order emails from this branch will send.\n\nNo supplier received this message.`,
  };
}

/** Turns a mail server error into words a manager can act on. Never includes the password or server reply. */
export function testEmailFailure(error: unknown): string {
  const e = (error && typeof error === 'object' ? error : {}) as {code?: unknown; responseCode?: unknown};
  const code = String(e.code || '');
  if (code === 'EAUTH' || e.responseCode === 535) return 'The mailbox refused the sign-in. Check the mailbox password (and that it belongs to this Branch Email), save, and try again.';
  if (['ENOTFOUND', 'EDNS', 'EAI_AGAIN'].includes(code)) return 'The SMTP server name could not be found. Check the spelling of the SMTP server, save, and try again.';
  if (['ETIMEDOUT', 'ECONNECTION', 'ECONNREFUSED', 'ESOCKET', 'ECONNRESET'].includes(code)) return 'The mail server did not answer. Check the SMTP server and try the other secure connection (port 465 or 587), save, and try again.';
  return 'The mail server did not accept the test email. Check the settings, save, and try again. If it keeps failing, ask your email provider whether SMTP sending is allowed for this mailbox.';
}
