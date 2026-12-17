# ADR-0009: Verifying Gradle dependencies with PGP signatures

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

[ADR-0006](0006-dependency-supply-chain.md) left Gradle dependency verification "under consideration" (issue #58).
Until now the backend build used whatever Maven Central and the Gradle Plugin Portal returned. npm checks every
package against the `integrity` hash in `package-lock.json`, but the backend had nothing comparable. That leaves
case 1 of ADR-0006 open for Maven artifacts: the same version, but a different file.

Gradle can verify artifacts against SHA-256 checksums or against their publishers' PGP signatures. Checksums alone
are "trust on first use": they record whatever was downloaded that day, and each dependency bump rewrites dozens of
entries that nobody can really review.

## Decision

Gradle verifies every dependency and plugin artifact, including POMs and Gradle module metadata:

- **`backend/gradle/verification-metadata.xml`** mostly lists **trusted keys per publisher group**, for example
  the Spring Builds key for `org.springframework.*`, `io.micrometer` and `io.projectreactor`. Gradle wrote some keys
  for one exact version; they are widened to the whole group, so a new version signed by the same key needs no
  change. A file signed by any other key, or not signed, fails the build.
- **SHA-256 only for unsigned artifacts.** Three files on the Gradle Plugin Portal are not signed:
  - `org.springframework.boot.gradle.plugin-<version>.pom` and
    `io.spring.dependency-management.gradle.plugin-<version>.pom`: plugin marker POMs, which only point at the
    real plugin jar. The jar itself is signed and checked against the Spring key.
  - `org.sonatype.oss:oss-parent:7` (pom): an old parent POM that was published without a signature.

  A checksum entry is tied to one version, so each bump of the Spring Boot or dependency-management plugin needs a
  new entry (see the procedure in CLAUDE.md).
- **`backend/gradle/verification-keyring.keys`** holds the exported public keys (ASCII armored). CI and the
  Docker build verify from this file and never contact a key server. A build from an empty Gradle home with key
  servers switched off passes.
- **Key servers are HTTPS** (`keyserver.ubuntu.com`, `keys.openpgp.org`), listed in the metadata file. They are
  only used when the file is regenerated. Gradle's defaults timed out for 9 of the 73 keys.
- **One `trusted-artifacts` rule:** `-sources.jar` and `-javadoc.jar`, which the IDE downloads. They never reach a
  compile or runtime classpath. There are no `ignored-keys`.
- **The backend Docker build** verifies too: it copies `gradle/` before resolving dependencies.

### Key fingerprints checked

All keys came from the key servers with an identity that matches the publisher. For two of them the
publisher's own documentation confirms the fingerprint. The others are trusted on that key-server identity
plus Maven Central's own signature requirement; no publisher page lists their fingerprints.

| Publisher (groups) | Fingerprint | Identity on key server | Confirmed by the publisher |
|---|---|---|---|
| Spring (`org.springframework.*`, `io.micrometer`, `io.projectreactor`, `io.spring.gradle`) | `48B0 86A7 D843 CFA2 58E8 3286 928F BF39 003C 0425` | Spring Builds (JAR Signing) | not confirmed |
| PostgreSQL JDBC (`org.postgresql`) | `86C0 1449 0973 9E0E E3D1 B545 305F 296E AC47 556B` | pgjdbc releases | yes: [jdbc.postgresql.org/security](https://jdbc.postgresql.org/security) |
| Apache Tomcat (`org.apache.tomcat.embed`) | `A9C5 DF4D 22E9 9998 D987 5A51 10C0 1C5A 2F60 59E7` | Mark E D Thomas (markt@apache.org) | yes: [Tomcat 11 KEYS](https://downloads.apache.org/tomcat/tomcat-11/KEYS) |
| Flyway (`org.flywaydb`) | `F791 57DB 9369 7AA3 2CD4 C46C C485 C5A8 43FA DB15` | Flyway (flyway@red-gate.com) | not confirmed |
| Jackson (`com.fasterxml.*`, `tools.jackson.*`) | `2811 8C07 0CB2 2A01 75A2 E8D4 3D12 CA2A C19F 3181` | Tatu Saloranta (cowtowncoder) | not confirmed |
| Testcontainers (`org.testcontainers`, `com.github.docker-java`) | `6E7F 9100 1765 5622 A899 639E E7D8 8DB8 427D E651` | Eddú Meléndez Gonzales | not confirmed |
| JUnit (`org.junit.*`, `org.opentest4j`, `org.apiguardian`) | `FF6E 2C00 1948 C5F2 F38B 0CC3 8591 1F42 5EC6 1B51` | Marc Philipp | not confirmed |
| Hibernate Validator (`org.hibernate.validator`) | `1452 F358 49B5 0750 F6A3 BBB4 B540 1135 8B35 2F85` | Hibernate CI | not confirmed |
| HikariCP (`com.zaxxer`) | `F3A9 0E6B 10E8 09F8 51AB 4FC5 4CC0 8E7F 47C3 EC76` | Brett Wooldridge | not confirmed |
| SLF4J / Logback (`org.slf4j`, `ch.qos.logback`) | `6020 0AC4 AE76 1F16 14D6 C467 66D6 8DAA 073B E985`, `475F 3B8E 59E6 E63A A780 6748 2C7B 12F2 A511 E325` | Ceki Gülcü | not confirmed |

## Alternatives considered

- **SHA-256 checksums only:** simpler to generate, but trust on first use, and every Dependabot bump rewrites many
  entries that nobody can check.
- **No verification, trusting HTTPS to Maven Central:** no protection against a tampered mirror, cache or proxy.
- **Trusting plugin marker POMs by pattern** (to avoid an entry per plugin bump): rejected for now. Every
  `trusted-artifacts` entry weakens the check, and the plugins are bumped rarely.

## Consequences

- A tampered or re-signed artifact fails `./gradlew build` locally, in CI and in the Docker build. A local test
  with a changed checksum and with the Spring key removed failed as expected.
- Most Dependabot bumps need no change. A bump that brings a new publisher key, a new unsigned artifact or a new
  plugin version fails CI until the metadata is regenerated and the new key is checked. The procedure is in
  CLAUDE.md.
- A trusted key covers a whole group. Someone holding that publisher's key can still publish a bad release
  (case 3 of ADR-0006). The Dependabot cooldown remains the defence there.
