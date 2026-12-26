import { memberOf } from "@ownside/core/forms";

export type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export const isField = (node: EventTarget | null): node is Field =>
  node instanceof HTMLInputElement ||
  node instanceof HTMLSelectElement ||
  node instanceof HTMLTextAreaElement;

/** Fields with one of these as their name, ID or autofill hint hold personal data. */
const personal = new Set(
  `account accountnum address address1 address2 address3 addressline1 addressline2 adres adresse age alter auth authpw
bic billingaddress billingaddress1 billingaddress2 calle cardnumber cc ccc cccsc cccvc cccvv ccexpiry ccexpmonth ccexpyear
ccname ccnumber cctype cell cellphone city clientid clientsecret company consumerkey consumersecret contrasenya contraseña
creditcard creditcardnumber cvc cvv dateofbirth debitcard dirección dob domain ebost email emailaddress emailadresse epos
epost eposta exp familyname firma firstname formlogin fullname gender geschlecht gst gstnumber handynummer hasło heslo iban
ibanaccountnum ibanaccountnumber id identifier indirizzo kennwort keyconsumerkey keyconsumersecret konto kontonr kontonummer
kredietkaart kreditkarte kreditkort lastname login mail mobiili mobile mobilne nachname name nickname off osoite parole pass
passord password passwort pasword paswort paword phone pin plz postalcode postcode postleitzahl privatekey publickey pw pwd
pword pwrd rue secret secretq secretquestion shippingaddress shippingaddress1 shippingaddress2 socialsec
socialsecuritynumber socsec sokak ssn steuernummer strasse street surname swift tax taxnumber tel telefon telefonnr
telefonnummer telefono telephone téléphone token tokenauth ulica user username vat vatnumber via vorname wachtwoord wagwoord
webhooksecret website zip zipcode`.split(/\s+/u)
);
const personalTypes = new Set(["email", "hidden", "password", "tel"]);
const buttons = new Set(["button", "reset", "submit"]);

const matches = (node: Node, selector: string) =>
  node instanceof Element && memberOf(node, "matches").call(node, selector);
const masksField = (node: Node) =>
  matches(node, "[data-matomo-mask], [data-piwik-mask]");
/** What a visitor types into an editor is as private as a field. */
const editor =
  '[contenteditable]:not([contenteditable="false" i], [data-matomo-unmask])';
/** A form with the mask attribute masks its fields, but not its text. */
const masksContent = (node: Node) =>
  matches(node, `[data-matomo-mask]:not(form), ${editor}`);
const unmasks = (node: Node) => matches(node, "[data-matomo-unmask]");
const ancestorsOf = (node: Node) => {
  const ancestors: Node[] = [];
  for (
    let parent = memberOf(node, "parentNode");
    parent;
    parent = memberOf(parent, "parentNode")
  ) {
    ancestors.push(parent);
  }
  return ancestors;
};

const isPersonal = (field: Field) =>
  ["name", "id", "autocomplete"].some((attribute) =>
    personal.has(
      (field.getAttribute(attribute) ?? "")
        .trim()
        .toLowerCase()
        .replaceAll(/[\s_-]+/gu, "")
    )
  );
/** Long numbers and addresses are personal in any field. */
const looksPersonal = (value: string) =>
  /^\d{7,24}$/u.test(value) || (value.includes("@") && value.length > 2);

/**
 * Tell if a field's value must stay hidden. Matomo hides all of them except those
 * that a page allows with data-matomo-unmask.
 */
export const isFieldMasked = (
  field: Field,
  capturesText: boolean,
  asksAncestors = false
) => {
  const type = (field.getAttribute("type") || "text").toLowerCase();
  if (buttons.has(field.type) && !masksField(field)) {
    return false;
  }
  const isChoice =
    type === "radio" ||
    type === "checkbox" ||
    field instanceof HTMLSelectElement;
  if (!capturesText) {
    return !isChoice;
  }
  const isText =
    type === "text" ||
    type === "number" ||
    field instanceof HTMLTextAreaElement;
  if (
    personalTypes.has(type) ||
    isPersonal(field) ||
    masksField(field) ||
    (!isChoice && isText && looksPersonal(field.value))
  ) {
    return true;
  }
  const ancestors = asksAncestors ? ancestorsOf(field) : [];
  if (ancestors.some(masksField)) {
    return true;
  }
  return !isChoice && !unmasks(field) && !ancestors.some(unmasks);
};

/** Tell if the texts in an element, such as its title, must stay hidden. */
export const isContentMasked = (node: Node) => {
  const nearest = [node, ...ancestorsOf(node)].find(
    (entry) => masksContent(entry) || unmasks(entry)
  );
  return nearest !== undefined && masksContent(nearest);
};
/** For text on its own, an element that allows and hides texts allows them. */
export const isTextMasked = (text: Node) => {
  const nearest = ancestorsOf(text).find(
    (entry) => masksContent(entry) || unmasks(entry)
  );
  return nearest !== undefined && !unmasks(nearest);
};
export const isPictureMasked = (picture: Element) =>
  masksContent(picture) ||
  (!unmasks(picture) && ancestorsOf(picture).some(masksContent));

/** Recordings show that a page has scripts, but not what is in them. */
export const isCode = (node: Node) => matches(node, "script, noscript");
export const isInCode = (node: Node) => ancestorsOf(node).some(isCode);

/** Replace every character. Passwords get a random length. */
export const stars = (text: string, hidesLength = false) => {
  const hidden = text.replaceAll(/./gu, (character) =>
    "*".repeat(character.length)
  );
  return hidesLength
    ? hidden + "*".repeat(Math.floor(Math.random() * 10) + 1)
    : hidden;
};
