import { appConfig } from "../../configs/app.config";

export default function Home(): Node {
  return <h1>{appConfig.brand.tagline}</h1>;
}
