/** Addresses of the typefaces that Insider's templates can name. */
export const SUBSETS = {
  cyrillic: "U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
  cyrillicExtended:
    "U+0460-052F, U+1C80-1C88, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
  devanagari:
    "U+0900-097F, U+1CD0-1CF6, U+1CF8-1CF9, U+200C-200D, U+20A8, U+20B9, U+25CC, U+A830-A839, U+A8E0-A8FB",
  greek: "U+0370-03FF",
  greekExtended: "U+1F00-1FFF",
  hebrew: "U+0590-05FF, U+20AA, U+25CC, U+FB1D-FB4F",
  latin:
    "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
  latinExtended:
    "U+0100-024F, U+0259, U+1E00-1EFF, U+2020, U+20A0-20AB, U+20AD-20CF, U+2113, U+2C60-2C7F, U+A720-A7FF",
  vietnamese: "U+0102-0103, U+0110-0111, U+1EA0-1EF9, U+20AB",
} as const;
export type Subset = keyof typeof SUBSETS;
export interface GoogleFont {
  /** The file of each subset. */
  files: Partial<Record<Subset, string>>;
  /** Names under which a computer can already have the typeface. */
  local: string[];
  path: string;
}
export const GOOGLE_FONTS = {
  Archivo: {
    files: {
      latin: "k3kQo8UDI-1M0wlSfdnoLg",
      latinExtended: "k3kQo8UDI-1M0wlSfdfoLnnA",
      vietnamese: "k3kQo8UDI-1M0wlSfdboLnnA",
    },
    local: ["Archivo Regular", "Archivo-Regular"],
    path: "archivo/v4",
  },
  Arvo: {
    files: { latin: "tDbD2oWUg0MKqScQ7Q" },
    local: ["Arvo"],
    path: "arvo/v11",
  },
  Cardo: {
    files: {
      greek: "wlp_gwjKBV1pqhv73IEp2A",
      greekExtended: "wlp_gwjKBV1pqhv03IEp2A",
      latin: "wlp_gwjKBV1pqhv43IE",
      latinExtended: "wlp_gwjKBV1pqhv23IEp2A",
    },
    local: ["Cardo", "Cardo-Regular"],
    path: "cardo/v10",
  },
  "Concert One": {
    files: {
      latin: "VEM1Ro9xs5PjtzCu-srDqSTijP4",
      latinExtended: "VEM1Ro9xs5PjtzCu-srDqSTsjP6yuQ",
    },
    local: ["Concert One", "ConcertOne-Regular"],
    path: "concertone/v9",
  },
  Cormorant: {
    files: {
      cyrillic: "H4clBXOCl9bbnla_nHIq65u9uqc",
      cyrillicExtended: "H4clBXOCl9bbnla_nHIq4pu9uqc",
      latin: "H4clBXOCl9bbnla_nHIq75u9",
      latinExtended: "H4clBXOCl9bbnla_nHIq4Zu9uqc",
      vietnamese: "H4clBXOCl9bbnla_nHIq4Ju9uqc",
    },
    local: ["Cormorant Regular", "Cormorant-Regular"],
    path: "cormorant/v7",
  },
  Exo: {
    files: {
      latin: "4UaOrEtFpBISc36j",
      latinExtended: "4UaOrEtFpBISfX6jyDM",
      vietnamese: "4UaOrEtFpBISfH6jyDM",
    },
    local: ["Exo Regular", "Exo-Regular"],
    path: "exo/v8",
  },
  "Fjalla One": {
    files: {
      latin: "Yq6R-LCAWCX3-6Ky7FAFrOF6kg",
      latinExtended: "Yq6R-LCAWCX3-6Ky7FAFrO96kigt",
    },
    local: ["Fjalla One", "FjallaOne-Regular"],
    path: "fjallaone/v6",
  },
  "Frank Ruhl Libre": {
    files: {
      hebrew: "j8_w6_fAw7jrcalD7oKYNX0QfAnPW7Ll4ajn",
      latin: "j8_w6_fAw7jrcalD7oKYNX0QfAnPW7Dl4Q",
      latinExtended: "j8_w6_fAw7jrcalD7oKYNX0QfAnPW77l4ajn",
    },
    local: ["Frank Ruhl Libre Regular", "FrankRuhlLibre-Regular"],
    path: "frankruhllibre/v4",
  },
  Karla: {
    files: {
      latin: "qkBbXvYC6trAT7RVLtw",
      latinExtended: "qkBbXvYC6trAT7RbLtyG5Q",
    },
    local: ["Karla", "Karla-Regular"],
    path: "karla/v7",
  },
  Lato: {
    files: {
      latin: "S6uyw4BMUTPHjx4wXg",
      latinExtended: "S6uyw4BMUTPHjxAwXjeu",
    },
    local: ["Lato Regular", "Lato-Regular"],
    path: "lato/v15",
  },
  Lora: {
    files: {
      cyrillic: "0QIvMX1D_JOuMw77I-NP",
      cyrillicExtended: "0QIvMX1D_JOuMwf7I-NP",
      latin: "0QIvMX1D_JOuMwr7Iw",
      latinExtended: "0QIvMX1D_JOuMwT7I-NP",
      vietnamese: "0QIvMX1D_JOuMwX7I-NP",
    },
    local: ["Lora Regular", "Lora-Regular"],
    path: "lora/v13",
  },
  Montserrat: {
    files: {
      cyrillic: "JTUSjIg1_i6t8kCHKm459W1hyzbi",
      cyrillicExtended: "JTUSjIg1_i6t8kCHKm459WRhyzbi",
      latin: "JTUSjIg1_i6t8kCHKm459Wlhyw",
      latinExtended: "JTUSjIg1_i6t8kCHKm459Wdhyzbi",
      vietnamese: "JTUSjIg1_i6t8kCHKm459WZhyzbi",
    },
    local: ["Montserrat Regular", "Montserrat-Regular"],
    path: "montserrat/v13",
  },
  "Noto Sans": {
    files: {
      cyrillic: "o-0IIpQlx3QUlC5A4PNr4TRAW_0",
      cyrillicExtended: "o-0IIpQlx3QUlC5A4PNr6DRAW_0",
      devanagari: "o-0IIpQlx3QUlC5A4PNr5DRAW_0",
      greek: "o-0IIpQlx3QUlC5A4PNr5jRAW_0",
      greekExtended: "o-0IIpQlx3QUlC5A4PNr6TRAW_0",
      latin: "o-0IIpQlx3QUlC5A4PNr5TRA",
      latinExtended: "o-0IIpQlx3QUlC5A4PNr6zRAW_0",
      vietnamese: "o-0IIpQlx3QUlC5A4PNr6jRAW_0",
    },
    local: ["Noto Sans", "NotoSans"],
    path: "notosans/v8",
  },
  "Open Sans": {
    files: {
      cyrillic: "mem8YaGs126MiZpBA-UFUZ0bbck",
      cyrillicExtended: "mem8YaGs126MiZpBA-UFWJ0bbck",
      greek: "mem8YaGs126MiZpBA-UFVp0bbck",
      greekExtended: "mem8YaGs126MiZpBA-UFWZ0bbck",
      latin: "mem8YaGs126MiZpBA-UFVZ0b",
      latinExtended: "mem8YaGs126MiZpBA-UFW50bbck",
      vietnamese: "mem8YaGs126MiZpBA-UFWp0bbck",
    },
    local: ["Open Sans Regular", "OpenSans-Regular"],
    path: "opensans/v16",
  },
  Oswald: {
    files: {
      cyrillic: "TK3iWkUHHAIjg752HT8Ghe4",
      latin: "TK3iWkUHHAIjg752GT8G",
      latinExtended: "TK3iWkUHHAIjg752Fz8Ghe4",
      vietnamese: "TK3iWkUHHAIjg752Fj8Ghe4",
    },
    local: ["Oswald Regular", "Oswald-Regular"],
    path: "oswald/v17",
  },
  Oxygen: {
    files: {
      latin: "2sDfZG1Wl4LcnbuKjk0m",
      latinExtended: "2sDfZG1Wl4LcnbuKgE0mV0Q",
    },
    local: ["Oxygen Regular", "Oxygen-Regular"],
    path: "oxygen/v8",
  },
  "PT Sans": {
    files: {
      cyrillic: "jizaRExUiTo99u79D0aExdGM",
      cyrillicExtended: "jizaRExUiTo99u79D0-ExdGM",
      latin: "jizaRExUiTo99u79D0KExQ",
      latinExtended: "jizaRExUiTo99u79D0yExdGM",
    },
    local: ["PT Sans", "PTSans-Regular"],
    path: "ptsans/v10",
  },
  "Playfair Display": {
    files: {
      cyrillic: "nuFiD-vYSZviVYUb_rj3ij__anPXDTjYgFE_",
      latin: "nuFiD-vYSZviVYUb_rj3ij__anPXDTzYgA",
      latinExtended: "nuFiD-vYSZviVYUb_rj3ij__anPXDTLYgFE_",
      vietnamese: "nuFiD-vYSZviVYUb_rj3ij__anPXDTPYgFE_",
    },
    local: ["Playfair Display Regular", "PlayfairDisplay-Regular"],
    path: "playfairdisplay/v14",
  },
  Poppins: {
    files: {
      devanagari: "pxiEyp8kv8JHgFVrJJbecmNE",
      latin: "pxiEyp8kv8JHgFVrJJfecg",
      latinExtended: "pxiEyp8kv8JHgFVrJJnecmNE",
    },
    local: ["Poppins Regular", "Poppins-Regular"],
    path: "poppins/v6",
  },
  Roboto: {
    files: {
      cyrillic: "KFOmCnqEu92Fr1Mu5mxKOzY",
      cyrillicExtended: "KFOmCnqEu92Fr1Mu72xKOzY",
      greek: "KFOmCnqEu92Fr1Mu4WxKOzY",
      greekExtended: "KFOmCnqEu92Fr1Mu7mxKOzY",
      latin: "KFOmCnqEu92Fr1Mu4mxK",
      latinExtended: "KFOmCnqEu92Fr1Mu7GxKOzY",
      vietnamese: "KFOmCnqEu92Fr1Mu7WxKOzY",
    },
    local: ["Roboto", "Roboto-Regular"],
    path: "roboto/v19",
  },
  Rubik: {
    files: {
      cyrillic: "iJWKBXyIfDnIV7nFrXyi0A",
      hebrew: "iJWKBXyIfDnIV7nDrXyi0A",
      latin: "iJWKBXyIfDnIV7nBrXw",
      latinExtended: "iJWKBXyIfDnIV7nPrXyi0A",
    },
    local: ["Rubik", "Rubik-Regular"],
    path: "rubik/v8",
  },
  "Source Sans Pro": {
    files: {
      cyrillic: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qPK7lqDY",
      cyrillicExtended: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qNa7lqDY",
      greek: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qO67lqDY",
      greekExtended: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qNK7lqDY",
      latin: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qOK7l",
      latinExtended: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qNq7lqDY",
      vietnamese: "6xK3dSBYKcSV-LCoeQqfX1RYOo3qN67lqDY",
    },
    local: ["Source Sans Pro Regular", "SourceSansPro-Regular"],
    path: "sourcesanspro/v12",
  },
  Spectral: {
    files: {
      cyrillic: "rnCr-xNNww_2s0amA9M9knj-SA",
      latin: "rnCr-xNNww_2s0amA9M5kng",
      latinExtended: "rnCr-xNNww_2s0amA9M3knj-SA",
      vietnamese: "rnCr-xNNww_2s0amA9M2knj-SA",
    },
    local: ["Spectral Regular", "Spectral-Regular"],
    path: "spectral/v5",
  },
  Ubuntu: {
    files: {
      cyrillic: "4iCs6KVjbNBYlgoKew72j00",
      cyrillicExtended: "4iCs6KVjbNBYlgoKcg72j00",
      greek: "4iCs6KVjbNBYlgoKfA72j00",
      greekExtended: "4iCs6KVjbNBYlgoKcw72j00",
      latin: "4iCs6KVjbNBYlgoKfw72",
      latinExtended: "4iCs6KVjbNBYlgoKcQ72j00",
    },
    local: ["Ubuntu Regular", "Ubuntu-Regular"],
    path: "ubuntu/v13",
  },
  "Work Sans": {
    files: {
      latin: "QGYsz_wNahGAdqQ43Rh_fKDp",
      latinExtended: "QGYsz_wNahGAdqQ43Rh_cqDpp_k",
    },
    local: ["Work Sans", "WorkSans-Regular"],
    path: "worksans/v4",
  },
} satisfies Record<string, GoogleFont>;
/** Typefaces on Insider's own host, as "<family>/<family>-<weight>". */
export const HOSTED_FONTS = [
  "Roboto-Medium",
  "Figtree-Regular",
  "Gilroy",
  "Gilroy-Bold",
  "Inter-Light",
  "Inter-ExtraBold",
  "Jaldi",
  "Jaldi-Bold",
  "Kodchasan",
  "Sansita",
  "Kodchasan-SemiBold",
  "Montserrat-SemiBold",
  "Poppins-SemiBold",
  "Bangers",
  "Baloo",
  "Rowdies",
  "Quicksand-Bold",
  "Quicksand-SemiBold",
  "Fredoka-SemiBold",
  "Fredoka",
  "Fredoka-Medium",
  "Fredoka-Bold",
  "Prompt-SemiBold",
  "TitanOne",
  "GloriaHallelujah",
  "SpaceGrotesk-Medium",
  "Knewave",
  "STIXTwoText-Medium",
  "BarlowCondensed-Bold",
  "PlusJakartaSans",
  "PlusJakartaSans-Medium",
  "Monoton",
  "MonaSans",
  "MonaSans-Medium",
  "PetitFormalScript",
  "JosefinSans-Bold",
  "Mulish-Bold",
  "Mulish-Medium",
  "PlusJakartaSans-SemiBold",
  "PlusJakartaSans-Bold",
  "Cinzel-Bold",
  "SourceSans3",
  "Manrope",
  "Inter-Bold",
  "Inter-SemiBold",
  "Raleway-SemiBold",
  "Anton",
  "HankenGrotesk",
  "Bayon",
  "ZalandoSansSemiExpanded",
  "ZalandoSansSemiExpanded-Bold",
  "ZalandoSansSemiExpanded-SemiBold",
  "AlbertSans",
  "AlbertSans-SemiBold",
  "AlbertSans-Medium",
  "AlbertSans-Black",
  "REM-SemiBold",
  "AlfaSlabOne",
  "BeVietnamPro-Bold",
  "BeVietnamPro-SemiBold",
  "Alexandria-Light",
  "Alexandria-SemiBold",
  "Nunito-Black",
];
/** Hosted typefaces whose file has another name. */
export const RENAMED_FONTS = {
  AntonSC: "Anton/AntonSC-Regular",
  "Baloo-2": "Baloo2/Baloo2",
  "Baloo-2-ExtraBold": "Baloo2/Baloo2-ExtraBold",
  "Baloo-2-SemiBold": "Baloo2/Baloo2-SemiBold",
  "DM Serif Display": "DM_Serif_Display/DMSerifDisplay-Regular",
  "Faster One": "Faster_One/FasterOne-Regular",
  Figtree: "Figtree/Figtree-VariableFont_wght",
  Inter: "Inter/Inter-VariableFont_wght",
  "Open Sans-Medium": "OpenSans/OpenSans-Medium",
  "Open Sans-SemiBold": "OpenSans/OpenSans-SemiBold",
  Orbitron: "Orbitron/Orbitron-VariableFont",
  "PottaOne-Regular": "PottaOneRegular/PottaOne-Regular",
  Prompt: "Prompt/Prompt-SemiBold",
  PublicSans: "PublicSans/PublicSans-VariableFont",
} as const;
