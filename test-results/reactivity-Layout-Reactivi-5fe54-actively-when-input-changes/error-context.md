# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - alert [ref=e2]
  - button "Open Next.js Dev Tools" [ref=e8] [cursor=pointer]:
    - img [ref=e9]
  - generic [ref=e12]:
    - region "Notifications alt+T"
    - generic [ref=e14]:
      - img [ref=e16]
      - heading "Sign in to your account" [level=2] [ref=e26]
      - generic [ref=e27]:
        - generic [ref=e29]:
          - img [ref=e31]
          - textbox "Enter your email" [ref=e34]
        - generic [ref=e35]:
          - generic [ref=e36]:
            - img [ref=e38]
            - textbox "Enter your password" [ref=e44]
            - img [ref=e46] [cursor=pointer]
          - link "Forgot password?" [ref=e52] [cursor=pointer]:
            - /url: /recover
        - generic [ref=e53]:
          - button "Sign in" [disabled]
          - generic [ref=e54]:
            - text: Don't have an account?
            - link "Sign up" [ref=e55] [cursor=pointer]:
              - /url: /register
            - generic [ref=e56]: "Version: 1.17.0"
```