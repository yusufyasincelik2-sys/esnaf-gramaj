/** Only what the user typed plus version and screen size: never shop, sales or customer data. */
export function buildFeedbackText(message: string): string {
  return [
    'Gramaj Hesap — sorun / öneri',
    message.trim(),
    '',
    `Sürüm: ${__APP_VERSION__}`,
    `Ekran: ${window.innerWidth}×${window.innerHeight}`,
    `Tarayıcı: ${navigator.userAgent}`,
  ].join('\n');
}
