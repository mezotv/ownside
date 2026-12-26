const money = "{ amount currencyCode }";
const discounts = `discountAllocations {
  discountedAmount ${money}
  ... on CartCodeDiscountAllocation { code }
  ... on CartAutomaticDiscountAllocation { title }
  ... on CartCustomDiscountAllocation { title }
}`;

/** What the hub shows of a cart. Not every storefront may read subscriptions. */
export const cartFields = (hasPlans: boolean) => `
  id
  checkoutUrl
  cost { subtotalAmount ${money} totalAmount ${money} }
  discountCodes { applicable code }
  ${discounts}
  lines(first: 50) {
    edges {
      node {
        id
        quantity
        cost { subtotalAmount ${money} totalAmount ${money} }
        ${discounts}
        ${hasPlans ? "sellingPlanAllocation { sellingPlan { id } }" : ""}
        merchandise {
          ... on ProductVariant {
            id
            title
            image { url }
            product { onlineStoreUrl title }
          }
        }
      }
    }
  }
`;

export const linesQuery = (hasPlans: boolean) => `query getCart($cartId: ID!) {
  cart(id: $cartId) { ${cartFields(hasPlans)} }
}`;

export const codesMutation = `mutation cartDiscountCodesUpdate($cartId: ID!, $discountCodes: [String!]!) {
  cartDiscountCodesUpdate(cartId: $cartId, discountCodes: $discountCodes) {
    cart { ${cartFields(false)} }
    userErrors { field message }
  }
}`;
