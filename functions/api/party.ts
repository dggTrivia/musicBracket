import { createParty, type PartyEnvironment } from "../../server/party";

export const onRequest = (context: {
  request: Request;
  env: PartyEnvironment;
}) => createParty(context.request, context.env);
