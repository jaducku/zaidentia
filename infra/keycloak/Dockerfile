# Keycloak with the Zaidentia login theme baked in (ADR-0022).
# Select it per realm with KEYCLOAK_LOGIN_THEME=zaidentia on the SRM server.
FROM quay.io/keycloak/keycloak:26.8.2
COPY --chown=1000:0 themes/zaidentia /opt/keycloak/themes/zaidentia
