const words = (text: string) => text.split(" ");

/** Plain values that every schema.org item may keep, in the order they are reported. */
export const sharedFields = words(
  "actionStatus availability bestRating contentRating encodingFormat eventAttendanceMode eventStatus highPrice inLanguage isAccessibleForFree isFamilyFriendly itemCondition itemListOrder lowPrice maximumAttendeeCapacity nonprofitStatus numberOfItems offerCount position price priceCurrency priceValidUntil publicAccess ratingCount ratingValue reviewCount smokingAllowed worstRating"
);

const actions = words(
  "Action BorrowAction ReadAction SearchAction SeekToAction SolveMathAction WatchAction"
);
const organizations = words(
  "AutoDealer Bakery BarOrPub CafeOrCoffeeShop CollegeOrUniversity Corporation DaySpa Dentist EducationalOrganization Electrician FoodEstablishment GovernmentOrganization HealthClub Hotel LegalService Library LibrarySystem LocalBusiness Locksmith LodgingBusiness MedicalBusiness NGO OnlineStore Organization PerformingGroup Pharmacy Physician Plumber RealEstateAgent Restaurant School SportsOrganization Store"
);
const places = words("Accommodation AdministrativeArea Country Place State");
const works = words(
  "CreativeWork 3DModel AboutPage Answer Article AudioObject Blog BlogPosting Book Clip CollectionPage Comment ContactPage Course CreativeWorkSeason CreativeWorkSeries DataCatalog DataDownload DataFeed Dataset DiscussionForumPosting Episode FAQPage Game HowTo HowToDirection HowToSection HowToStep HowToTip ImageObject LearningResource MediaObject Message MobileApplication Movie MusicPlaylist MusicRecording NewsArticle Photograph PodcastEpisode PodcastSeries ProfilePage QAPage Question Quiz Recipe Review ScholarlyArticle SearchResultsPage SiteNavigationElement SocialMediaPosting SoftwareApplication TVEpisode TVSeries TechArticle VacationRental VideoGame VideoObject WebApplication WebPage WebPageElement WebSite"
);
const events = words(
  "Event BroadcastEvent BusinessEvent EducationEvent Festival MusicEvent SportsEvent TheaterEvent"
);
const products = words(
  "Product Car IndividualProduct ProductGroup ProductModel"
);
const offers = words("Offer AggregateOffer");
const rating = ["AggregateRating"];

/** A field with plain values, or one that holds items of these types. An empty list allows all. */
export type FieldRule = "plain" | readonly string[];
type Rules = readonly (readonly [name: string, rule: FieldRule])[];
const plain = (names: string): Rules =>
  words(names).map((name) => [name, "plain"] as const);

const groups: readonly (readonly [types: readonly string[], rules: Rules])[] = [
  [["AggregateOffer"], [["offers", ["Offer"]]]],
  [["Brand"], plain("name")],
  [["BreadcrumbList", "ItemList"], [["itemListElement", ["ListItem"]]]],
  [
    works,
    [
      ...plain(
        "genre dateCreated dateModified datePublished expires learningResourceType educationalLevel educationalUse interactivityType"
      ),
      ["aggregateRating", rating],
      ["potentialAction", actions],
      ["publisher", organizations],
    ],
  ],
  [
    events,
    [
      ...plain("startDate endDate previousStartDate"),
      ["aggregateRating", rating],
      ["offers", offers],
    ],
  ],
  [["ListItem"], [["item", []]]],
  [["Offer"], [["seller", organizations]]],
  [
    organizations,
    [
      ...plain("name legalName foundingDate dissolutionDate"),
      ["aggregateRating", rating],
      ["brand", ["Brand"]],
    ],
  ],
  [places, [["aggregateRating", rating]]],
  [
    products,
    [
      ...plain(
        "name sku mpn gtin gtin8 gtin12 gtin13 gtin14 productID productGroupID asin model category color material pattern size productionDate releaseDate"
      ),
      ["brand", ["Brand", "Organization"]],
      ["manufacturer", organizations],
      ["offers", offers],
      ["aggregateRating", rating],
    ],
  ],
  [
    ["Service"],
    [
      ...plain("name serviceType category"),
      ["provider", organizations],
      ["areaServed", places],
      ["offers", offers],
      ["aggregateRating", rating],
    ],
  ],
  [["OfferCatalog"], [...plain("name"), ["itemListElement", []]]],
];

/** Which fields a recording keeps of each schema.org type. */
export const typeFields: ReadonlyMap<string, Rules> = new Map(
  groups.flatMap(([types, rules]) =>
    types.map((type): [string, Rules] => [type, rules])
  )
);
