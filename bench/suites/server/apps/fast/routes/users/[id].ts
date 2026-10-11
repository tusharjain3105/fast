import { userBody } from "../../../shared/page.ts";

export function GET({ params }: { params: { id: string } }): ReturnType<typeof userBody> {
  return userBody(params.id);
}
