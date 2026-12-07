# Get Branches

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/method/logi360.api.get_branches:
    get:
      summary: Get Branches
      deprecated: false
      description: >-
        ## Get Branches


        **Endpoint:**  

        `GET {baseUrl}/api/method/logi360.api.get_branches`


        **Description:** Retrieves all active branches.


        **Headers:**

        ```

        Authorization: token <api_key>:<api_secret>

        Content-Type: application/json

        ```


        **Response:**  

        - 200 OK: Branch list retrieved successfully.  

        - 400 Bad Request: No branch found.


        **Example Request:**

        ```javascript

        let headersList = {
          "Accept": "*/*",
          "Authorization": "token bf1a7ce75dacf51:63b8931e70aee27"
        };


        let response = await
        fetch("https://app-t.pickndropnepal.com/api/method/logi360.api.get_branches",
        { 
          method: "GET",
          headers: headersList
        });


        let data = await response.text();

        console.log(data);

        ```


        ---
      tags:
        - Branch
      parameters:
        - name: Authorization
          in: header
          description: ''
          required: false
          example: token bf1a7ce75dacf51:63b8931e70aee27
          schema:
            type: string
      responses:
        '200':
          description: Branches retrieved successfully.
          content:
            application/json:
              schema:
                type: object
                properties:
                  message:
                    type: object
                    properties:
                      status:
                        type: string
                      status_code:
                        type: integer
                      message:
                        type: string
                      data:
                        type: object
                        properties:
                          branches:
                            type: array
                            items:
                              type: object
                              properties:
                                name:
                                  type: string
                                branch_name:
                                  type: string
                                area:
                                  type: array
                                  items:
                                    type: string
                                status:
                                  type: string
                                branch_type:
                                  type: string
                                branch_code:
                                  type: string
                              required:
                                - name
                                - branch_name
                                - area
                                - status
                                - branch_type
                                - branch_code
                              x-apidog-orders:
                                - name
                                - branch_name
                                - area
                                - status
                                - branch_type
                                - branch_code
                        required:
                          - branches
                        x-apidog-orders:
                          - branches
                    required:
                      - status
                      - status_code
                      - message
                      - data
                    x-apidog-orders:
                      - status
                      - status_code
                      - message
                      - data
                required:
                  - message
                x-apidog-orders:
                  - message
              example:
                message:
                  status: success
                  status_code: 200
                  message: Branches retrieved successfully.
                  data:
                    branches:
                      - name: Bhaktapur
                        branch_name: Bhaktapur
                        area: []
                        status: Active
                        branch_type: Branch
                        branch_code: BKT
                      - name: Lalitpur
                        branch_name: Lalitpur
                        area:
                          - Lalitpur Valley
                          - Kupantool
                        status: Active
                        branch_type: Branch
                        branch_code: LAT
          headers: {}
          x-apidog-name: OK
        '400':
          description: Error retrieving branches.
          content:
            application/json:
              schema:
                type: object
                properties:
                  status:
                    type: string
                  message:
                    type: string
                  error_code:
                    type: string
                required:
                  - status
                  - message
                  - error_code
                x-apidog-orders:
                  - status
                  - message
                  - error_code
              example:
                status: error
                message: error_message
                error_code: error_code
          headers: {}
          x-apidog-name: Bad Request
      security: []
      x-apidog-folder: Branch
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-20060149-run
components:
  schemas: {}
  securitySchemes:
    ApiTokenAuth:
      type: apikey
      in: header
      name: Authorization
      description: 'Format: token <api_key>:<api_secret>'
servers:
  - url: https://app-t.pickndropnepal.com
    description: Test Environment
  - url: https://pickndropnepal.com
    description: Production Environment
security:
  - ApiTokenAuth: []
    x-apidog:
      schemeGroups:
        - id: 44qFUSysVW2GKLbPKOV1o
          schemeIds:
            - ApiTokenAuth
      required: true
      use:
        id: 44qFUSysVW2GKLbPKOV1o
      scopes:
        44qFUSysVW2GKLbPKOV1o:
          ApiTokenAuth: []

```
