// The capture sheet and Studio share a GitHub sign-in only for the same relay.
const signInRelay = "feedback:signin-relay";
const popupPrefix = "feedback-signin-";

export function tokenFor(relay) {
  try {
    return localStorage.getItem("feedback:" + relay + ":token");
  } catch {
    return null;
  }
}
export function forgetToken(relay) {
  try {
    localStorage.removeItem("feedback:" + relay + ":token");
    localStorage.removeItem("feedback:" + relay + ":login");
  } catch {
    /* Storage may be disabled in the embedding app. */
  }
}
export function signIn(relay, product) {
  const back = location.origin + location.pathname + location.search;
  const url = new URL("/v1/auth/start", relay);
  url.search = new URLSearchParams({ product, return: back });
  sessionStorage.setItem(signInRelay, relay);
  try {
    if (
      !window.open(
        url,
        popupPrefix + crypto.randomUUID(),
        "popup,width=520,height=720",
      )
    )
      throw Error(
        "Allow the sign-in popup, then choose Sign in with GitHub again.",
      );
  } finally {
    sessionStorage.removeItem(signInRelay);
  }
}
export function finishSignIn() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has("feedback_token") && !params.has("feedback_error")) return;
  let relay;
  try {
    relay = sessionStorage.getItem(signInRelay);
  } catch {
    /* Unavailable. */
  }
  const token = params.get("feedback_token");
  try {
    if (relay && token)
      localStorage.setItem("feedback:" + relay + ":token", token);
    if (relay && token && params.get("feedback_login"))
      localStorage.setItem(
        "feedback:" + relay + ":login",
        params.get("feedback_login"),
      );
    sessionStorage.removeItem(signInRelay);
  } catch {
    /* Still remove the callback fragment when browser storage is unavailable. */
  } finally {
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search,
    );
    if (window.name.startsWith(popupPrefix) && window.opener) window.close();
  }
}
