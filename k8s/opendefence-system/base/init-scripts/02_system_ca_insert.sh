#!/bin/bash
# Add our CA to the main cacerts store
# Remove the old root key (if exists)
echo "RM root"
keytool -delete -cacerts \
  -alias "RM_Root" \
  -storepass "changeit"
# Add root key
keytool -noprompt -import -trustcacerts -cacerts \
  -file "/cert/tls.crt" \
  -alias "RM_Root" \
  -storepass "changeit"

# Remove the old intermediate key (if exists)
echo "RM intermediate"
keytool -delete -cacerts \
  -alias "RM_Intermediate" \
  -storepass "changeit"
# Add intermediate key
keytool -noprompt -import -trustcacerts -cacerts \
  -file "/cert/tls.crt" \
  -alias "RM_Intermediate" \
  -storepass "changeit"
