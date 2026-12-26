/** The 32-bit FNV-1a hash of the UTF-16 code units, as eight hexadecimal digits. */
export const hashText = (text: string) => {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line no-bitwise, unicorn/prefer-code-point -- The hash is defined on 16-bit units and 32-bit words.
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01_00_01_93);
  }
  // oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
  return (hash >>> 0).toString(16).padStart(8, "0");
};
