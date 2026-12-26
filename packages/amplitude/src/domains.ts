// Public suffixes with two labels, and hosting services that give each customer a subdomain.
const suffixes = new Set(
  [
    "ac.in ac.jp ac.kr ac.th ac.uk ac.za appspot.com asn.au azurewebsites.net",
    "cloudfront.net myshopify.com blogspot.com co.ca co.in co.jp co.kr co.nz",
    "co.th co.uk co.za com.ar com.au com.br com.cn com.hk com.in com.jp com.kr",
    "com.mx com.pl com.sg com.tr com.tw ed.jp edu.au edu.br edu.cn edu.hk",
    "edu.sg edu.th edu.tr edu.tw firebaseapp.com fly.dev gc.ca geek.nz",
    "github.io gitlab.io go.jp go.kr go.th gob.ar gob.mx gov.au gov.br gov.cn",
    "gov.hk gov.in gov.pl gov.sg gov.tr gov.tw gov.uk gov.za govt.nz gr.jp",
    "herokuapp.com id.au idv.hk iwi.nz lg.jp ltd.uk maori.nz me.uk mil.kr",
    "ne.jp ne.kr net.au net.br net.cn net.hk net.in net.nz net.pl net.sg",
    "net.tr net.tw net.za onrender.com or.jp or.kr or.th org.ar org.au org.br",
    "org.cn org.hk org.in org.mx org.nz org.pl org.sg org.tw org.uk org.za",
    "pages.dev pe.kr plc.uk re.kr res.in sch.uk vercel.app netlify.app",
    "workers.dev",
  ].flatMap((line) => line.split(" "))
);
const lastLabels = (hostname: string, count: number) =>
  hostname.split(".").slice(-count).join(".");

/** Whether the last two labels are shared by unrelated sites. */
export const hasSharedSuffix = (hostname: string) =>
  hostname.split(".").length > 2 && suffixes.has(lastLabels(hostname, 2));

/** The domain that one organization registers, such as `example.co.uk`. */
export const topLevelDomain = (hostname: string) =>
  lastLabels(hostname, hasSharedSuffix(hostname) ? 3 : 2);

export const isWithin = (hostname: string, domain: string) =>
  `.${hostname.replace(/^\./u, "")}`.endsWith(`.${domain.replace(/^\./u, "")}`);
