import { mount } from "../../src/shared/Shell";
import { Milestones } from "../../src/screens/Milestones";
import { Feed } from "../../src/screens/Feed";
import { Payouts } from "../../src/screens/Payouts";
import { Templates } from "../../src/screens/Templates";
import { Outbox } from "../../src/screens/Outbox";
import { Tickets } from "../../src/screens/Tickets";

/**
 * NB 360: the internal team's view of everything and payout approvals, plus every
 * VH360 function (email templates, outbox, a VH's milestones via the VH filter). VHs use VH360.
 */
mount({
  app: "nb360",
  name: "NB 360",
  who: "NB 360 is for the NB Loans internal team; VHs use VH360.",
  otherUrl: import.meta.env.VITE_VH360_URL as string | undefined,
  otherName: "VH360",
  notifications: true,
  tabs: (me) => [
    { id: "feed", label: "Feed", show: true, render: () => <Feed app="nb360" seeAll /> },
    { id: "milestones", label: "Referral milestones", show: true, render: () => <Milestones app="nb360" seeAll /> },
    {
      id: "tickets",
      label: "Tickets",
      show: me.ticketTeams.length > 0 || me.can.seeAll,
      render: () => <Tickets teams={me.ticketTeams} seeAll={me.can.seeAll} />,
    },
    { id: "payouts", label: "Payout approvals", show: me.can.approvePayouts, render: () => <Payouts /> },
    {
      id: "templates",
      label: "Email templates",
      show: true,
      render: () => <Templates canEdit={me.can.editTemplates} canApprove={me.can.approveTemplates} />,
    },
    { id: "outbox", label: "Outbox", show: true, render: () => <Outbox canRetry={me.can.editTemplates || me.can.seeAll} /> },
  ],
});
