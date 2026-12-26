export interface ChatLabels {
  accountError: string;
  accountLabel: string;
  branding: string;
  chooseDate: string;
  chooseTime: string;
  close: string;
  dismiss: string;
  emailError: string;
  emailLabel: string;
  messageHint: string;
  nameError: string;
  nameLabel: string;
  offline: string;
  open: string;
  phoneError: string;
  phoneLabel: string;
  send: string;
  submit: string;
  /** Receives the names of the people who are typing. */
  typing: (names: readonly string[]) => string;
}

export const englishLabels: ChatLabels = {
  accountError: "Enter the name of your organization.",
  accountLabel: "Organization Name",
  branding: "Conversations by ActiveCampaign",
  chooseDate: "Select Date",
  chooseTime: "Select Time",
  close: "Close chat",
  dismiss: "Dismiss message",
  emailError: "Please enter a valid email.",
  emailLabel: "Email Address",
  messageHint: "Type your message here",
  nameError: "Enter your name.",
  nameLabel: "Full Name",
  offline: "Offline",
  open: "Open chat",
  phoneError: "Enter your phone number.",
  phoneLabel: "Phone Number",
  send: "Send",
  submit: "Submit",
  typing([first = "", second = "", ...others]) {
    if (!second) {
      return `${first} is typing`;
    }
    return others.length > 0
      ? `${first}, ${second}, and others are typing`
      : `${first} and ${second} are typing`;
  },
};
