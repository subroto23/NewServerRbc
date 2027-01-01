// Tests never send real email: replace the mail transport with one that only records.
const nodemailer = require("nodemailer");
const sent = [];
nodemailer.createTransport = () => ({
  sendMail: async (msg) => { sent.push(msg); return { messageId: "test-" + sent.length, accepted: [].concat(msg?.to || []) }; },
  verify: async () => true,
  close: () => {},
});
global.__sentMail = sent;
