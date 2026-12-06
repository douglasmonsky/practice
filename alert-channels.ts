import { EmailAlertChannel } from 'checkly/constructs'

// Where failure alerts go. Add more channels here (Slack, PagerDuty, SMS, webhooks)
// and list them in checkly.config.ts to have every check use them.
export const emailChannel = new EmailAlertChannel('email-raccoon', {
  address: 'douglas.monsky@gmail.com',
  sendFailure: true,
  sendRecovery: true,
  sendDegraded: false,
})
