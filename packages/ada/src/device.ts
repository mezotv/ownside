const phones = /iPhone|iPod|android|webOS/iu;

/** Phones show the chat on the whole screen. Narrow windows of a computer do not. */
export const isPhone = () => phones.test(navigator.userAgent);
