import { kebabCase, trim } from "es-toolkit";

type ExternalLink = `http${"s" | ""}://` | "mailto:" | "tel:";
export type Href = `${"/" | "#" | ExternalLink}${string}`;

export class MenuItem {
  public readonly label: string;
  public readonly href: Href;

  constructor(name: string, href: Href) {
    this.label = trim(name);
    this.href = trim(href) as Href;
  }

  public get isExternal(): boolean {
    return /^https?:\/\//.test(this.href);
  }

  /** Ready to spread onto <a> tags */
  public get linkProps() {
    return {
      href: this.href,
      ...(this.isExternal && {
        target: "_blank" as const,
        rel: "noopener noreferrer",
      }),
    };
  }

  static fromName(name: string) {
    const cleanName = trim(name);
    const slug = kebabCase(cleanName);
    const href: Href = slug === "home" ? "/" : `/${slug}`;
    return new MenuItem(cleanName, href);
  }
}

const appConfig = {
  menus: {
    primary: [
      MenuItem.fromName("Home"),
      MenuItem.fromName("Blogs"),
      MenuItem.fromName("About"),
      MenuItem.fromName("Contact Us"),
    ],
  },
} as const;

export type AppConfig = typeof appConfig;
export default appConfig;
