import { mount } from "../../src/shared/Shell";
import { Milestones } from "../../src/screens/Milestones";
import { Feed } from "../../src/screens/Feed";
import { Templates } from "../../src/screens/Templates";
import { Outbox } from "../../src/screens/Outbox";

/** VH360: what VHs use, plus Branding's and leadership's email templates and outbox. */
mount({
  app: "vh360",
  name: "VH360",
  who: "VH360 is for Vertical Heads.",
  otherUrl: import.meta.env.VITE_NB360_URL as string | undefined,
  otherName: "NB 360",
  tabs: (me) => {
    const mail = me.can.editTemplates || me.can.approveTemplates || me.can.seeAll;
    return [
      { id: "milestones", label: "My milestones", show: true, render: () => <Milestones app="vh360" seeAll={me.can.seeAll} /> },
      { id: "feed", label: "Feed", show: true, render: () => <Feed app="vh360" seeAll={me.can.seeAll} /> },
      {
        id: "templates",
        label: "Email templates",
        show: mail,
        render: () => <Templates canEdit={me.can.editTemplates} canApprove={me.can.approveTemplates} />,
      },
      { id: "outbox", label: "Outbox", show: mail, render: () => <Outbox canRetry={me.can.editTemplates || me.can.seeAll} /> },
    ];
  },
});
