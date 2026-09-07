<?xml version="1.0" encoding="UTF-8"?>
<!-- Fork of /opt/templates/CoreConfig.tpl from ghcr.io/pvarki/tak-server:5.8.69-260818
     (pvarki/docker-atak-server, takserver/templates/CoreConfig.tpl).

     TWO deltas only, both defaulting to the image's behaviour:
       1. the federation keystore path is env-driven (TAK_FED_KEYSTORE_FILE)
       2. the <federation> tail is spliced from a generated file when one exists

     Why a fork at all: start-tak.sh regenerates CoreConfig.xml from this template on
     every container start, so federation config made through the admin UI does not
     survive a restart. This is the only place it can be made durable.

     On a tak-image tag bump, diff this against the new tag's template before merging.
     Delete this file once the upstream image ships both hooks. -->
<Configuration xmlns="http://bbn.com/marti/xml/config"
        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
        xsi:schemaLocation="/opt/tak/CoreConfig.xsd">
    <network multicastTTL="5">
        <input _name="stdssl" protocol="tls" port="8089" coreVersion="2"/>

        <!-- default web connectors
        <connector port="8443" _name="https"/>
        <connector port="8444" useFederationTruststore="true" _name="fed_https"/>
        <connector port="8446" clientAuth="false" _name="cert_https"/>
        -->
        <!-- Disable webtak and non-admin user interfaces -->
        <connector port="8443" _name="https" enableWebtak="{{getenv "WEBTAK_ENABLE" "false"}}" enableNonAdminUI="false" />
    </network>
{{if getenv "LDAP_BIND_PASSWORD" ""}}
    <auth default="ldap" x509groups="true" x509addAnonymous="false">
        <File location="/opt/tak/data/UserAuthenticationFile.xml"/>
        <ldap url="{{getenv "LDAP_URL" "ldap://openldap:1389"}}"
              updateinterval="60"
              userstring="uid={username},ou=users,dc=example,dc=org"
              style="DS"
              ldapSecurityType="simple"
              serviceAccountDN="cn={{getenv "LDAP_BIND_USER" "admin"}},dc=example,dc=org"
              serviceAccountCredential="{{getenv "LDAP_BIND_PASSWORD" ""}}"
              groupBaseRDN="ou=groups,dc=example,dc=org"
              groupObjectClass="groupOfNames"
              groupNameExtractorRegex="(?:cn|CN)=(?:tak_)?(.+?),"
              groupprefix="CN=tak_"
        />
    </auth>
{{else}}
    <auth x509groups="true" x509addAnonymous="false">
        <File location="/opt/tak/data/UserAuthenticationFile.xml"/>
    </auth>
{{end}}
    <submission ignoreStaleMessages="false" validateXml="false"/>

    <subscription reloadPersistent="false">
    </subscription>

    <repository enable="true" numDbConnections="50" primaryKeyBatchSize="500" insertionBatchSize="500">
      <connection url="jdbc:postgresql://{{getenv "POSTGRES_ADDRESS" "tak-database"}}:5432/{{getenv "POSTGRES_DB" "cot"}}" username="{{.Env.POSTGRES_USER}}" password="{{.Env.POSTGRES_PASSWORD}}" />
    </repository>

    <repeater enable="true" periodMillis="3000" staleDelayMillis="15000">
        <!-- Examples -->
        <repeatableType initiate-test="/event/detail/emergency[@type='911 Alert']" cancel-test="/event/detail/emergency[@cancel='true']" _name="911"/>
        <repeatableType initiate-test="/event/detail/emergency[@type='Ring The Bell']" cancel-test="/event/detail/emergency[@cancel='true']" _name="RingTheBell"/>
        <repeatableType initiate-test="/event/detail/emergency[@type='Geo-fence Breached']" cancel-test="/event/detail/emergency[@cancel='true']" _name="GeoFenceBreach"/>
        <repeatableType initiate-test="/event/detail/emergency[@type='Troops In Contact']" cancel-test="/event/detail/emergency[@cancel='true']" _name="TroopsInContact"/>
    </repeater>

    <dissemination smartRetry="false" />

    <filter>
        <flowtag enable="false" text=""/>
        <streamingbroker enable="true"/>
        <scrubber enable="false" action="overwrite"/>
    </filter>

    <buffer>
        <queue enableStoreForwardChat="true">
            <priority/>
        </queue>
        <latestSA enable="true"/>
    </buffer>

    <security>
        <tls context="TLSv1.2"
            keymanager="SunX509"
            keystore="JKS" keystoreFile="/opt/tak/data/certs/files/takserver.jks" keystorePass="{{.Env.TAKSERVER_CERT_PASS}}"
            truststore="JKS" truststoreFile="/opt/tak/data/certs/files/truststore-root.jks" truststorePass="{{.Env.CA_PASS}}"
            enableOCSP="{{getenv "TAK_OCSP_ENABLE" "false"}}"
            />
    </security>

    <federation allowFederatedDelete="false" allowMissionFederation="true" allowDataFeedFederation="true" enableMissionFederationDisruptionTolerance="true" missionFederationDisruptionToleranceRecencySeconds="43200" enableFederation="true" enableDataPackageAndMissionFileFilter="false">
        <federation-server port="9000" coreVersion="2" v1enabled="false" v2port="9001" v2enabled="true" webBaseUrl="https://{{.Env.TAK_SERVER_ADDRESS}}:8443/Marti">
            <!-- Federation v2 is mutual TLS, so this keystore is our TLS *client* identity to
                 the peer as well as our server identity on 9001. Let's Encrypt stopped issuing
                 the clientAuth EKU in 2026, so takserver.jks cannot be used here any more.
                 Default preserves the image's behaviour; k8s points it at fed-keystore.jks. -->
            <tls keystore="JKS" keystoreFile="{{getenv "TAK_FED_KEYSTORE_FILE" "certs/files/takserver.jks"}}" keystorePass="{{.Env.TAKSERVER_CERT_PASS}}" truststore="JKS" truststoreFile="certs/files/fed-truststore.jks" truststorePass="{{.Env.CA_PASS}}" context="TLSv1.2" keymanager="SunX509"/>
            <federation-port port="9000" tlsVersion="TLSv1.2"/>
            <v1Tls tlsVersion="TLSv1.2"/>
            <v1Tls tlsVersion="TLSv1.3"/>
            <!-- Off by default, matching the XSD default. Token auth is a second front
                 door: it bypasses fed-truststore.jks and the <federateCA> fingerprint
                 list entirely. Nothing here uses it, so leave it shut and do not
                 publish 9002. -->
            <federation-token-authentication enabled="{{getenv "TAK_FEDERATION_TOKEN_AUTH" "false"}}" tls="true" port="9002"/>
        </federation-server>
{{- /* CoreConfig.xsd fixes the child order of <federation>:
         federation-server, federation-outgoing*, mission-disruption-tolerance?,
         federate*, fileFilter (required), federateCA*
       fileFilter sits BETWEEN the two elements federation needs, so one splice point
       has to own the whole tail. federation-init.sh generates this file; it is never
       hand-authored, because bad content here breaks gomplate in every container. */}}
{{if file.Exists "/opt/tak/data/federation/federation-extra.xml"}}
{{- file.Read "/opt/tak/data/federation/federation-extra.xml"}}
{{- else}}
        <fileFilter>
            <fileExtension>pref</fileExtension>
        </fileFilter>
{{- end}}
    </federation>

    <logging
        auditLoggingEnabled="true"
        httpAccessEnabled="true"
        jsonFormatEnabled="true"
    />

</Configuration>
