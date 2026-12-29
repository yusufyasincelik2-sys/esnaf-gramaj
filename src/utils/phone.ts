/** Turkish mobile number as wa.me expects it (905xxxxxxxxx), or '' so WhatsApp asks for the contact. */
export function whatsAppPhone(raw: string | undefined): string {
  const national = (raw ?? '').replace(/\D/g, '').replace(/^(?:0090|90|0)(?=5\d{9}$)/, '');
  return /^5\d{9}$/.test(national) ? `90${national}` : '';
}
