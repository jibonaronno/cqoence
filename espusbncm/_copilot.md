
Q:
I plugged the device, my windows 11 detected an ethernet interface, should I assign an ip address manually ?
Q:
I do not want to make it as an USB wifi bridge. Rather I want to assign a default IP address initially and this device will act as a web server with a small default web page. suppose this device's default ip should be 192.168.20.1 . I should be able to assign an IP address manually for my host (example : 192.168.20.10) . Remove the wifi bridge, add a small web server page, edit the code as required.
Answer:
Implemented standalone USB NCM networking:

Device IP: 192.168.20.1/24
Host IP: 192.168.20.10/24
Wi-Fi bridge removed
HTTP server added at http://192.168.20.1/
Updated tusb_ncm_main.c:87, dependencies, test, and README.md:20
Validated successfully: build, flash, ping, and HTTP all pass with


