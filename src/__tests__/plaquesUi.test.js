// QR plaque screens: the group page lists the group's species (from the API,
// not hard-coded) and offers registration; the register form sends the right
// body with consent unticked by default.
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PlaqueGroupScreen from "../screens/PlaqueGroupScreen";
import PlaqueRegisterScreen from "../screens/PlaqueRegisterScreen";

const GROUP = { slug: "bearded-dragon", name: "Bearded Dragon", species: ["central-bearded-dragon", "eastern-bearded-dragon", "pygmy-bearded-dragon"] };
const ok = (data) => ({ ok: true, status: 200, json: async () => data });

test("group page: species from the group, linked when the visitor can open species pages", async () => {
  const fetchImpl = jest.fn(async () => ok({ group: GROUP }));
  const onSpecies = jest.fn();
  const onRegister = jest.fn();
  render(<PlaqueGroupScreen slug="bearded-dragon" plaqueCode="ab2c" canOpen onSpecies={onSpecies} onRegister={onRegister} fetchImpl={fetchImpl} />);
  expect(await screen.findByText("Bearded Dragon")).toBeInTheDocument();
  expect(fetchImpl.mock.calls[0][0]).toBe("/api/plaque?group=bearded-dragon");
  for (const n of ["Central Bearded Dragon", "Eastern Bearded Dragon", "Pygmy Bearded Dragon"]) expect(screen.getByText(n)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Pygmy Bearded Dragon"));
  expect(onSpecies).toHaveBeenCalledWith("pygmy-bearded-dragon");
  expect(screen.getByText("AB2C")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Register plaque" }));
  expect(onRegister).toHaveBeenCalledWith("AB2C");
});

test("group page: no links without species access, no register card without a valid code", async () => {
  const onSpecies = jest.fn();
  render(<PlaqueGroupScreen slug="bearded-dragon" plaqueCode="nope" canOpen={false} onSpecies={onSpecies} onRegister={() => {}} fetchImpl={async () => ok({ group: GROUP })} />);
  fireEvent.click(await screen.findByText("Central Bearded Dragon"));
  expect(onSpecies).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Register plaque" })).toBeNull();
});

test("register: consent unticked by default, species required, body as the server expects", async () => {
  const calls = [];
  const fetchImpl = jest.fn(async (url, init = {}) => {
    calls.push({ url, init });
    return init.method === "POST" ? ok({ ok: true }) : ok({ plaque: { code: "AB2C", group: GROUP } });
  });
  render(<PlaqueRegisterScreen code="ab2c" fetchImpl={fetchImpl} />);
  const consent = await screen.findByRole("checkbox");
  expect(consent.checked).toBe(false);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "keeper@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Register plaque" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose your species.");
  fireEvent.click(screen.getByLabelText("Eastern Bearded Dragon"));
  fireEvent.click(screen.getByRole("button", { name: "Register plaque" }));
  expect(await screen.findByText("You're registered")).toBeInTheDocument();
  const post = calls.find(c => c.init.method === "POST");
  expect(JSON.parse(post.init.body)).toEqual({ code: "AB2C", email: "keeper@example.com", species: "eastern-bearded-dragon", marketingConsent: false, website: "" });
  expect(post.init.headers["Content-Type"]).toBe("application/json");
});

test("register: an unknown code says so", async () => {
  render(<PlaqueRegisterScreen code="QQ2Q" fetchImpl={async () => ({ ok: false, status: 404, json: async () => ({}) })} />);
  await waitFor(() => expect(screen.getByText("We couldn't find that plaque")).toBeInTheDocument());
});
