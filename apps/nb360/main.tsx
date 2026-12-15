import { mount } from "../../src/shared/Shell";
import { Tickets } from "../../src/screens/Tickets";

/**
 * NB 360: a standalone app, independent of the NB Hub. For now it is only the query
 * ticketing system between CRM, Payouts, Banking Alliance and Collections.
 */
mount({
  app: "nb360",
  name: "NB 360",
  who: "NB 360 is for CRM, Payouts, Banking Alliance and Collections.",
  notifications: true,
  tabs: (me) => [
    {
      id: "tickets",
      label: "Tickets",
      show: me.ticketTeams.length > 0 || me.can.seeAll,
      render: () => <Tickets teams={me.ticketTeams} seeAll={me.can.seeAll} />,
    },
  ],
});
