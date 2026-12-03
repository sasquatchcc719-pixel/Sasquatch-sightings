export function voiceConfig() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID
  const apiKeySid = process.env.TWILIO_API_KEY_SID
  const apiKeySecret = process.env.TWILIO_API_KEY_SECRET
  const twimlAppSid = process.env.TWILIO_TWIML_APP_SID
  return accountSid && apiKeySid && apiKeySecret && twimlAppSid
    ? { accountSid, apiKeySid, apiKeySecret, twimlAppSid }
    : null
}
