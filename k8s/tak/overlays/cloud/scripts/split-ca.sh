#!/bin/sh

awk '/-----BEGIN CERTIFICATE-----/{n++; f="/ca_public/cert-"n".pem"} {print > f}' $1
mv /ca_public/cert-1.pem /ca_public/root_ca.pem
cp /ca_public/cert-2.pem /ca_public/intermediate_ca.pem
mv /ca_public/cert-2.pem /ca_public/miniwerk_ca.pem
