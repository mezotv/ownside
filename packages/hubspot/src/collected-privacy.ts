import type { CollectedField } from "./collected-scan.js";

/** What languages call the secret of an account. HubSpot never sends these answers. */
const secretWords = new Set([
  "adgangskode",
  "captcha",
  "clave",
  "contrasenya",
  "contraseña",
  "geslo",
  "hasło",
  "heslem",
  "heslo",
  "jelszó",
  "kata laluan",
  "kata sandi",
  "kennwort",
  "kodeord",
  "lozinka",
  "lösenord",
  "mot de passe",
  "mật khẩu mở khóa",
  "parola",
  "parola d'ordine",
  "parolă",
  "passord",
  "password",
  "passwort",
  "paswoord",
  "salasana",
  "senha",
  "slaptažodis",
  "tunnussana",
  "wachtwoord",
  "wagwoord",
  "zaporka",
  "şifre",
  "κωδικό πρόσβασης",
  "парола",
  "пароль",
  "סיסמה",
  "كلمه الس",
  "পাসওয়ার্ড",
  "পাসওয়ার্ড৷",
  "รหัสผ่าน",
  "パスワード",
  "密码",
  "密碼",
  "비밀번호",
]);
const cardLabels = [
  "american express",
  "amex",
  "card number",
  "ccv",
  "credit card",
  "cvc",
  "cvv",
  "expiration",
  "expiry",
  "mastercard",
  "secure code",
];
const cardNames = ["cc-num", "cc-number"];
/** The first digits and the lengths of the numbers that card networks issue. */
const cardNumbers = [
  /^(?:4026|4175|4405|4508|4844|4913|4917)\d{12}$/u,
  /^(?:5018|5020|5038|5612|5893|6304|6759|676[1-3]|0604|6390)\d{12}$/u,
  /^5019\d{12}$/u,
  /^636\d{13}$/u,
  /^(?:62|88)\d{14}$/u,
  /^4\d{12}(?:\d{3})?$/u,
  /^5[1-5]\d{14}$/u,
  /^3[47]\d{13}$/u,
  /^3(?:0[0-5]|[68]\d)\d{11}$/u,
  /^6(?:011|5\d{2})\d{12}$/u,
  /^(?:2131|1800|35\d{3})\d{11}$/u,
];

/** Names join words with signs, as in `user[secret]` and `new_secret`. */
const wordsOf = (name: string) => name.toLowerCase().split(/[^\p{L}\p{M}]+/u);
/**
 * Answers that never leave the page. HubSpot knows a secret by its whole label or name. A
 * button that reveals one also turns it into plain text, so its other marks count here too.
 */
export const isSecret = ({ attributes, label, name }: CollectedField) =>
  secretWords.has(label.toLowerCase()) ||
  secretWords.has(name.toLowerCase()) ||
  wordsOf(name).some((word) => secretWords.has(word)) ||
  /(?:current|new)-pass/iu.test(attributes.autocomplete ?? "");
/** Answers about payment cards, which stop the whole submission. */
export const isPayment = ({
  attributes,
  label: rawLabel,
  name,
  value,
}: CollectedField) => {
  const label = rawLabel.toLowerCase();
  const number = value.replaceAll(/[ -]/gu, "");
  return (
    cardLabels.some((text) => label.includes(text)) ||
    cardNames.some((text) => name.toLowerCase().includes(text)) ||
    /(?:^|\s)cc-number(?:\s|$)/iu.test(attributes.autocomplete ?? "") ||
    (label.includes("security code") && /^\d{3,4}$/u.test(value)) ||
    cardNumbers.some((pattern) => pattern.test(number))
  );
};
