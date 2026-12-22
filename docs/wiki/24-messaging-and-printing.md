# Families without email or smartphones

## SMS and WhatsApp

Set `MESSAGE_WEBHOOK_URL` (and optionally `MESSAGE_WEBHOOK_TOKEN`, sent as a Bearer token) on the server. SchoolKick POSTs:

```json
{ "channel": "sms", "to": "+919800000000", "text": "School name: A fee invoice for a child linked to your account needs attention." }
```

Any 2xx reply counts as accepted. Point it at your provider or a small relay. WhatsApp providers usually require pre-approved message templates: handle that in the relay.

A number is added by the person (**Security**) or by the office (**People → Phone messages**, with a note of how they agreed). Messages never contain learner names, marks or amounts. They follow the same quiet hours as email. When phone is the only way to reach someone, failures are retried like email.

This adapter is tested against a mock only, not a real provider. It needs a parent account (with an email address as its sign-in name).

## Printing

- **Fees → Fee slips:** one slip per student with unpaid amounts, optionally for one class.
- **Notices → Print:** a paper copy of a notice.
- **Progress card → View and print.**
- Invitation QR sheets are under **Set up**.
