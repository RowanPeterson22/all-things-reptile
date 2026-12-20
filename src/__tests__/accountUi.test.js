// The plaque page, My animals and Account (ATR keeper accounts, D7 step 1).
// The keeper's sign-in state is set directly; /api/plaque is a mocked fetch.
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import PlaqueScreen from "../screens/PlaqueScreen";
import AnimalsScreen from "../screens/AnimalsScreen";
import AccountScreen from "../screens/AccountScreen";
import { __setSessionForTests } from "../account/session";
import { __resetKeeperForTests } from "../account/keeper";

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const ALICE = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "alice@example.com" };
const ACCOUNT = { account: { email: ALICE.email, displayName: null, marketingConsent: false }, animals: [] };
const SPECIES_PLAQUE = { code: "AB2C", name: null, species: ["pygmy-bearded-dragon"], claimable: true, yours: false, animal: null };

// One fake API for everything the screens call.
const api = (over = {}) => {
  const calls = [];
  const fn = jest.fn(async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined });
    const u = new URL(url, "https://app.test");
    const scope = u.searchParams.get("scope");
    if (scope === "account") return ok(over.account || ACCOUNT);
    if (scope === "claim") return ok({ animal: { id: "x1", species: "pygmy-bearded-dragon", name: "Spike", plaque: "AB2C", createdAt: "2026-12-20" } });
    if (scope === "animals") return ok({ animal: { id: "n1", species: "woma-python", name: "Wally", plaque: null, createdAt: "2026-12-21" } });
    if (u.searchParams.get("code")) return ok({ plaque: over.plaque || SPECIES_PLAQUE });
    return { ok: false, status: 404, json: async () => ({}) };
  });
  fn.calls = calls;
  return fn;
};

beforeEach(() => { __resetKeeperForTests(); });
afterEach(() => { act(() => __setSessionForTests({ status: "off", user: null })); });

describe("a plaque's page", () => {
  test("a species plaque: the species and its care guide; signed out, registering asks you to sign in", async () => {
    act(() => __setSessionForTests({ status: "out", user: null }));
    const onSpecies = jest.fn();
    render(<PlaqueScreen code="ab2c" canOpen canRegister onSpecies={onSpecies} fetchImpl={api()} />);
    expect(await screen.findByText("Pygmy Bearded Dragon")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open the care guide" }));
    expect(onSpecies).toHaveBeenCalledWith("pygmy-bearded-dragon");
    expect(screen.getByTestId("sign-in")).toHaveTextContent("Register this plaque");
    expect(screen.getByRole("button", { name: "Email me a code" })).toBeInTheDocument();
  });

  test("signed in: straight to the claim code; registering adds it to My animals", async () => {
    act(() => __setSessionForTests({ status: "in", user: ALICE }));
    const fetchImpl = api();
    render(<PlaqueScreen code="AB2C" canOpen canRegister onSpecies={() => {}} onAnimals={() => {}} fetchImpl={fetchImpl} />);
    await screen.findByTestId("plaque-claim");
    expect(screen.queryByTestId("sign-in")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Register plaque" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("claim code");
    fireEvent.change(screen.getByLabelText("Claim code"), { target: { value: "nxzn-uw7c" } });
    fireEvent.change(screen.getByLabelText("Your animal's name (optional)"), { target: { value: "Spike" } });
    fireEvent.click(screen.getByRole("button", { name: "Register plaque" }));
    expect(await screen.findByTestId("plaque-yours")).toHaveTextContent("Spike is in My animals");
    const post = fetchImpl.calls.find(c => c.method === "POST");
    expect(post.url).toBe("/api/plaque?scope=claim");
    expect(post.body).toEqual({ code: "AB2C", claimCode: "nxzn-uw7c", species: "pygmy-bearded-dragon", name: "Spike" });
  });

  test("already yours: nothing to fill in", async () => {
    act(() => __setSessionForTests({ status: "in", user: ALICE }));
    render(<PlaqueScreen code="AB2C" canOpen canRegister onSpecies={() => {}} onAnimals={() => {}} fetchImpl={api({ plaque: { ...SPECIES_PLAQUE, yours: true, animal: { id: "x1", name: "Spike" } } })} />);
    expect(await screen.findByTestId("plaque-yours")).toHaveTextContent("This plaque is yours");
    expect(screen.queryByLabelText("Claim code")).toBeNull();
  });

  test("a group plaque lists its species and asks which one; registration closed says so", async () => {
    act(() => __setSessionForTests({ status: "in", user: ALICE }));
    const group = { code: "GR2P", name: "Bearded Dragon", species: ["central-bearded-dragon", "eastern-bearded-dragon"], claimable: true, yours: false, animal: null };
    const { unmount } = render(<PlaqueScreen code="GR2P" canOpen canRegister onSpecies={() => {}} fetchImpl={api({ plaque: group })} />);
    expect(await screen.findByText("Bearded Dragon")).toBeInTheDocument();
    expect(screen.getByText("This plaque covers 2 species. Pick yours for its care guide.")).toBeInTheDocument();
    expect(screen.getByText("Your species")).toBeInTheDocument();
    unmount();
    render(<PlaqueScreen code="GR2P" canOpen canRegister={false} onSpecies={() => {}} fetchImpl={api({ plaque: group })} />);
    expect(await screen.findByText("Plaque registration opens soon")).toBeInTheDocument();
  });
});

describe("My animals", () => {
  test("signed out: sign in first", () => {
    act(() => __setSessionForTests({ status: "out", user: null }));
    render(<AnimalsScreen canOpen onSpecies={() => {}} />);
    expect(screen.getByTestId("sign-in")).toHaveTextContent("Sign in to see your animals");
  });

  test("signed in: the list, and adding one by hand", async () => {
    global.fetch = api({ account: { ...ACCOUNT, animals: [{ id: "x1", species: "pygmy-bearded-dragon", name: "Spike", plaque: "AB2C", createdAt: "2026-12-20" }] } });
    act(() => __setSessionForTests({ status: "in", user: ALICE }));
    const onSpecies = jest.fn();
    render(<AnimalsScreen canOpen onSpecies={onSpecies} />);
    expect(await screen.findByText("Spike")).toBeInTheDocument();
    expect(screen.getByText("Pygmy Bearded Dragon · Plaque AB2C")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Care guide" }));
    expect(onSpecies).toHaveBeenCalledWith("pygmy-bearded-dragon");
    fireEvent.click(screen.getByRole("button", { name: "Add an animal" }));
    fireEvent.change(screen.getByLabelText("Find a species"), { target: { value: "woma" } });
    fireEvent.click(screen.getByRole("button", { name: /Woma Python/ }));
    fireEvent.change(screen.getByLabelText("Name (optional)"), { target: { value: "Wally" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to My animals" }));
    expect(await screen.findByText("Wally")).toBeInTheDocument();
    const post = global.fetch.calls.find(c => c.method === "POST");
    expect(post.body).toEqual({ species: "woma-python", name: "Wally" });
  });
});

describe("Account", () => {
  test("signed in: email, news opt-in unticked by default, sign out", async () => {
    global.fetch = api();
    act(() => __setSessionForTests({ status: "in", user: ALICE }));
    render(<AccountScreen />);
    expect(await screen.findByText("alice@example.com")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(screen.getByRole("button", { name: "Delete everything" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
    expect(screen.getByRole("button", { name: "Delete everything" })).toBeEnabled();
  });

  test("accounts not configured: says so instead of a broken form", () => {
    act(() => __setSessionForTests({ status: "off", user: null }));
    render(<AccountScreen />);
    expect(screen.getByText("ATR accounts aren't switched on yet.")).toBeInTheDocument();
  });
});
