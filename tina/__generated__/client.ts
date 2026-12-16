import { createClient } from "tinacms/dist/client";
import { queries } from "./types.js";
export const client = createClient({ url: "https://content.tinajs.io/4.1/content/1dbcea2a-4d68-482f-94ef-fea385ca2683/github/drafts", token: "dummy", queries,  });
export default client;
  