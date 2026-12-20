// QR plaque group page: lists the group's species (from the API, not
// hard-coded) and offers registration. The plaque page, My animals and
// Account: accountUi.test.js.
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PlaqueGroupScreen from "../screens/PlaqueGroupScreen";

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

