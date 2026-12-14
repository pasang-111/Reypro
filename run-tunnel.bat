@echo off
rem Hosts both ports publicly (anonymous). Run `devtunnel user login` once first.
devtunnel host -p 8000 3000 --allow-anonymous
