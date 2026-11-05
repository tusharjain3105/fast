import { userBody } from "../../../../shared/page.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return Response.json(userBody((await params).id));
}
