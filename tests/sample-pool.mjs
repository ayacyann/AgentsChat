// Deliberately configured accounts for UI tests. The application does not
// install these accounts or shortcuts on a fresh profile.
import { fromMagpie } from "../src/agents/engines.ts";
import { models } from "../src/agents/workbuddy.ts";

export const direct = models.map((model, i) =>
  fromMagpie("direct", model, "magpie-" + i),
);
export const supplied = [
  ...direct,
  fromMagpie("workbuddy", models[0], "quick-workbuddy-deepseek"),
  fromMagpie("workbuddy", models[1], "quick-workbuddy-glm"),
  fromMagpie("zcode", models[1], "quick-zcode-glm"),
  fromMagpie("dsh", models[0], "dsh-flash"),
];
export const configured = {
  "agentschat.routes": supplied,
  "agentschat.solo.1": direct,
  "agentschat.rooms.2": [
    {
      id: "setup",
      mode: "team",
      lead: "primary",
      slots: { primary: direct[0], secondary: direct[1] },
      rows: [],
    },
  ],
};

export async function seedProfile(page, settings = configured) {
  await page.addInitScript((data) => {
    if (localStorage.getItem("initialized-fixture")) return;
    for (const [key, value] of Object.entries(data))
      localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem("initialized-fixture", "true");
  }, settings);
}
