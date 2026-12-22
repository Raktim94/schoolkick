// Single source for the visible FAQ on /faq/ and on the home page, and for both FAQPage JSON-LD blocks.
export const faqs: [string, string][] = [
 [
  "Is SchoolKick really free?",
  "Yes. The software is free and open source under AGPL-3.0-only, with no per-student or per-teacher fee. You pay only for the server it runs on and for any optional help you choose to buy. Source and licence are on GitHub."
 ],
 [
  "Who owns the school's data, and where is it stored?",
  "The school does. SchoolKick runs on a server you control and keeps all records in your own PostgreSQL database, in a Docker volume on that machine. Nothing is sent to NodeDR, and the marketing site loads no analytics or third-party scripts."
 ],
 [
  "What does it cost to run?",
  "It needs a small Linux, Windows or macOS machine that can run Docker, or a Node.js and PostgreSQL setup. For the Ubuntu or Debian package, one command installs Docker if it is missing, then starts the app and its database as a service."
 ],
 [
  "How do I install it?",
  "On Ubuntu or Debian run the one-line installer from the install page. It checks the package's SHA-256 checksum before installing. Docker Compose, CasaOS and a plain Node.js setup are also documented, each with the commands and what they change."
 ],
 [
  "Which port does it use, and who can reach it?",
  "The Docker, source and current Debian package installs serve the app on port 3847 and listen on this machine only (127.0.0.1) by default. Put an HTTPS reverse proxy or tunnel in front of it, or set BIND_ADDRESS to expose it deliberately. Debian packages published as v0.1.0 used port 8480."
 ],
 [
  "Can anyone sign up and create a school on my server?",
  "On a fresh install, yes: the first visit creates your institution and owner account. After that the sign-in page no longer offers it and the server refuses it, so strangers cannot create institutions on your server. Staff and guardians are invited from inside the school."
 ],
 [
  "What happens when a teacher corrects attendance?",
  "The original mark is kept. A correction is a new entry with a required reason, written to an append-only history, so the register shows who changed what and when instead of silently overwriting it."
 ],
 [
  "Do families need an app?",
  "No. Guardians use a normal web browser on a phone or computer and see only the learners linked to them. There is no native mobile app yet."
 ],
 [
  "Does it handle tuition and fee payments?",
  "It issues fee invoices, records cash, check and ACH payments, and produces receipts with a verification page and PDF. Amounts are shown in dollars by default (any ISO currency works). A member of the school office records each check, ACH transfer or cash payment against the invoice; SchoolKick does not move money. Hosted checkout currently supports a test provider only, with no real card or bank adapter."
 ],
 [
  "How do I move from a spreadsheet?",
  "Upload a CSV of learners and guardians. SchoolKick validates it in a dry run and shows the result row by row before anything is saved, so you can fix errors first."
 ],
 [
  "Is it secure? Has it been audited?",
  "Access is role-checked and data is separated with PostgreSQL row-level security. No independent security, accessibility or legal audit has been done, and the early release says so. Back up your data and read the security notes before holding real records."
 ],
 [
  "What is not built yet?",
  "Live card or bank payment processing (the adapters have only run against a test provider), learner photos on ID cards, regulator-specific report templates, teacher QR check-in, learning content and native mobile apps. The extra interface languages are drafts without native-speaker review, and there has been no manual screen-reader audit. The roadmap page tracks what is available now and what is planned."
 ]
];
