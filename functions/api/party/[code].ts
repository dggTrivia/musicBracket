import { partyRoom, type PartyEnvironment } from "../../../server/party";

export const onRequest = (context: {
  request: Request;
  env: PartyEnvironment;
  params: { code: string };
}) => partyRoom(context.request, context.env, context.params.code);
