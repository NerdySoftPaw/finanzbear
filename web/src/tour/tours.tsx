// Texts of the onboarding tours. Ids are stored per user on the server once seen.
import { t } from "../i18n";
import type { Pose } from "../components/Mascot";
import type { TourStep } from "./Tour";

/** "**bold**" in a translated text → <strong>. */
function rich(text: string) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
}
const p = (key: string) => () => <p>{rich(t(key))}</p>;
const list = (base: string, n: number) => () => (
  <ul>
    {Array.from({ length: n }, (_, i) => (
      <li key={i}>{rich(t(`${base}.item${i + 1}`))}</li>
    ))}
  </ul>
);

/** Title and body are getters: the texts follow the current language (not frozen at module load). */
function step(base: string, body: () => React.ReactNode, extra: { target?: string; tab?: string; pose?: Pose } = {}): TourStep {
  return {
    ...extra,
    get title() {
      return t(`${base}.title`);
    },
    get body() {
      return body();
    },
  };
}

export const WELCOME = "welcome";

/** Main tour after the welcome slides (overview and header). */
export const MAIN: TourStep[] = [
  step("w.shell.tour.main.plan", p("w.shell.tour.main.plan.body"), { target: "plan", tab: "overview" }),
  step("w.shell.tour.main.tabs", p("w.shell.tour.main.tabs.body"), { target: "tabs" }),
  step("w.shell.tour.main.hero", p("w.shell.tour.main.hero.body"), { target: "hero", tab: "overview" }),
  step("w.shell.tour.main.todo", p("w.shell.tour.main.todo.body"), { target: "todo" }),
  step("w.shell.tour.main.quick-add", p("w.shell.tour.main.quick-add.body"), { target: "quick-add" }),
  step("w.shell.tour.main.actions", p("w.shell.tour.main.actions.body"), { target: "actions" }),
  step("w.shell.tour.main.end", p("w.shell.tour.main.end.body"), { pose: "celebrate" }),
];

/** Short tips on the first visit of a tab. */
export const TAB_TOURS: Record<string, TourStep[]> = {
  costs: [
    step("w.shell.tour.costs.entry-add", p("w.shell.tour.costs.entry-add.body"), { target: "entry-add", pose: "think" }),
    step("w.shell.tour.costs.import", p("w.shell.tour.costs.import.body"), { target: "import" }),
    step("w.shell.tour.costs.entry-details", p("w.shell.tour.costs.entry-details.body"), { target: "entry-details" }),
  ],
  incomes: [
    step("w.shell.tour.incomes.entry-add", p("w.shell.tour.incomes.entry-add.body"), { target: "entry-add", pose: "think" }),
  ],
  debts: [
    step("w.shell.tour.debts.debt-add", p("w.shell.tour.debts.debt-add.body"), { target: "debt-add", pose: "think" }),
    step("w.shell.tour.debts.debt-card", p("w.shell.tour.debts.debt-card.body"), { target: "debt-card" }),
    step("w.shell.tour.debts.payoff", p("w.shell.tour.debts.payoff.body"), { target: "payoff" }),
  ],
  savings: [
    step("w.shell.tour.savings.saving-add", p("w.shell.tour.savings.saving-add.body"), { target: "saving-add", pose: "think" }),
    step("w.shell.tour.savings.saving-card", p("w.shell.tour.savings.saving-card.body"), { target: "saving-card" }),
  ],
  expenses: [
    step("w.shell.tour.expenses.expense-add", p("w.shell.tour.expenses.expense-add.body"), { target: "expense-add", pose: "think" }),
    step("w.shell.tour.expenses.ledger", p("w.shell.tour.expenses.ledger.body"), { target: "ledger" }),
  ],
  fuel: [
    step("w.shell.tour.fuel.fuel-add", p("w.shell.tour.fuel.fuel-add.body"), { target: "fuel-add", pose: "think" }),
    step("w.shell.tour.fuel.fuel-cards", p("w.shell.tour.fuel.fuel-cards.body"), { target: "fuel-cards" }),
    step("w.shell.tour.fuel.fuel-map", p("w.shell.tour.fuel.fuel-map.body"), { target: "fuel-map" }),
    step("w.shell.tour.fuel.quick-add", p("w.shell.tour.fuel.quick-add.body"), { target: "quick-add" }),
  ],
  accounts: [
    step("w.shell.tour.accounts.accounts", p("w.shell.tour.accounts.accounts.body"), { target: "accounts", pose: "coins" }),
    step("w.shell.tour.accounts.bookings", p("w.shell.tour.accounts.bookings.body"), { target: "bookings" }),
  ],
  settings: [
    step("w.shell.tour.settings.persons", p("w.shell.tour.settings.persons.body"), { target: "persons", pose: "think" }),
    step("w.shell.tour.settings.notifications", p("w.shell.tour.settings.notifications.body"), { target: "notifications" }),
    step("w.shell.tour.settings.members", p("w.shell.tour.settings.members.body"), { target: "members" }),
  ],
};

/**
 * "Neu in finanzbear": shown once to users who already know the app. New users get
 * them marked as seen with the welcome tour. Newest last.
 */
export const WHATS_NEW: { id: string; steps: TourStep[] }[] = [
  {
    id: "new:0.2.8",
    steps: [
      step("w.shell.tour.new0_2_8.1", list("w.shell.tour.new0_2_8.1", 3), { pose: "celebrate" }),
      step("w.shell.tour.new0_2_8.2", p("w.shell.tour.new0_2_8.2.body"), { target: "reconcile", tab: "overview" }),
    ],
  },
  {
    id: "new:0.2.17",
    steps: [
      step("w.shell.tour.new0_2_17.1", p("w.shell.tour.new0_2_17.1.body"), { target: "tab-fuel", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.14",
    steps: [
      step("w.shell.tour.new0_2_14.1", p("w.shell.tour.new0_2_14.1.body"), { target: "tab-fuel", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.13",
    steps: [
      step("w.shell.tour.new0_2_13.1", p("w.shell.tour.new0_2_13.1.body"), { target: "quick-add", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.28",
    steps: [
      step("w.shell.tour.new0_2_28.1", p("w.shell.tour.new0_2_28.1.body"), { target: "tab-accounts", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.29",
    steps: [
      step("w.shell.tour.new0_2_29.1", p("w.shell.tour.new0_2_29.1.body"), { target: "accounts", tab: "accounts", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.30",
    steps: [
      step("w.shell.tour.new0_2_30.1", p("w.shell.tour.new0_2_30.1.body"), { target: "bookings", tab: "accounts", pose: "think" }),
    ],
  },
  {
    id: "new:0.2.40",
    steps: [
      step("w.shell.tour.new0_2_40.1", list("w.shell.tour.new0_2_40.1", 4), { target: "accounts", tab: "accounts", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.41",
    steps: [
      step("w.shell.tour.new0_2_41.1", list("w.shell.tour.new0_2_41.1", 4), { target: "accounts", tab: "accounts", pose: "celebrate" }),
    ],
  },
  {
    id: "new:0.2.42",
    steps: [
      step("w.shell.tour.new0_2_42.1", list("w.shell.tour.new0_2_42.1", 4), { target: "new-recurring", tab: "accounts", pose: "think" }),
    ],
  },
  {
    id: "new:0.3.0",
    steps: [
      step("w.shell.tour.new0_3_0.1", list("w.shell.tour.new0_3_0.1", 4), { target: "tabs", pose: "celebrate" }),
    ],
  },
];
