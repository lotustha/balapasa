# Create Order

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/v2/method/logi360.api.create_order:
    post:
      summary: Create Order
      deprecated: false
      description: >-
        ## Create Order


        **Endpoint:**  

        `POST {baseUrl}/api/v2/method/logi360.api.create_order`


        **Description:** Creates a vendor order.


        **Headers:**

        ```

        Authorization: token <api_key>:<api_secret>

        Content-Type: application/json

        ```


        **Request Body Fields:**  

        | Field | Type | Required | Description |

        |-------|------|----------|-------------|

        | express_delivery | int | No | Set 1 for Express Delivery, 0 for
        Regular Delivery. Default: 0. (Optional) |

        | vendorTrackingNumber | string | No | The vendor tracking number
        associated with the order. ( Referece ID) |

        | codAmount | number | Yes | COD amount (0 if paid), The Cash on
        Delivery (COD) amount includes both the product price and the delivery
        charge. <br>*COD = Product Price + Delivery Charge*|

        | orderDescription | string | Yes | Order description |

        | customerName | string | Yes | Customer name |

        | landmark | string | No | Landmark |

        | primaryMobileNo | string | Yes | Primary contact (10 digits) |

        | secondaryMobileNo | string | No | Secondary contact (10 digits) |

        | destinationBranch | string | Yes | Destination branch <br> *[Get
        Branches API](/get-branches-20060149e0)*|

        | destinationCityArea | string | Yes | Destination area |

        | weight | number | No | Package weight (kg) |

        | orderType | string | No | Default `Regular` |

        | instruction | string | No | Special instructions |

        | businessAddress | string | No | Pickup address  <br> *[Get Business
        Address API](/get-business-address-20060150e0)* |

        | ref | string | No | your identity given by pick & drop |

        | dimWeight             | object           | No       | Dimensional
        weight details of the package |

        | dimWeight.length      | number           | Yes      | Length of the
        package |

        | dimWeight.width       | number           | Yes      | Width of the
        package |

        | dimWeight.height      | number           | Yes      | Height of the
        package |

        | dimWeight.unit        | string           | Yes      | Unit of
        measurement for dimensions ("Inch","Meter","cm")  Default `cm` |

        | customerLatitude | string | No | Latitude of  customer Geolocation |

        | customerLongitude | string | No | Longitude of  customer Geolocation |

        | log | array | No | Order status logs |


        **Example Request -1 :**

        ```bash

        curl -X POST
        "https://app-t.pickndropnepal.com/api/v2/method/logi360.api.create_order"
        \
          -H "Authorization: token bf1a7ce75dacf51:63b8931e70aee27" \
          -H "Content-Type: application/json" \
          -d '{
            "customerName": "Prasant",
            "primaryMobileNo": "1234567890",
            "destinationBranch": "KATHMANDU VALLEY",
            "codAmount": 200.00,
            "orderDescription": "A package containing electronics",
            "weight": 1
          }'


        let response = await
        fetch("https://app-t.pickndropnepal.com/api/v2/method/logi360.api.create_order",
        { 
          method: "POST",
          body: bodyContent,
          headers: headersList
        });


        let data = await response.text();

        console.log(data);

        ```


        **Example Request -2 :**


        ```bash

        curl -X POST
        'https://app-t.pickndropnepal.com/api/method/logi360.api.create_order' \
          --header 'Authorization: token bf1a7ce75dacf51:63b8931e70aee27' \
          --header 'Content-Type: application/json' \
          --data-raw '{
            "customerName": "Prasant",
            "primaryMobileNo": "1234567890",
            "secondaryMobileNo": "0987654321",
            "destinationCityArea": "Downtown Town",
            "landmark": "123 Main St, Suite 100",
            "destinationBranch": "KATHMANDU VALLEY",
            "codAmount": 200.00,
            "orderDescription": "A package containing electronics",
            "instruction": "Handle with care",
            "Weight": 1,
            "dimWeight": {
              "length": 30,
              "width": 20,
              "height": 15,
              "unit": "cm"
            },
            "customerLatitude": "27.7172",
            "customerLongitude": "85.3240",
            "ref": "software_name",
            "log": [
              { "status": "Order Initialized", "timestamp": "2025-05-13T09:00:00Z" },
              { "status": "Validated Customer Info", "timestamp": "2025-05-13T09:01:30Z" },
              { "status": "Awaiting Submission", "timestamp": "2025-05-13T09:02:00Z" }
            ]
          }'
      tags:
        - Orders
      parameters:
        - name: Authorization
          in: header
          description: ''
          required: false
          example: token bf1a7ce75dacf51:63b8931e70aee27
          schema:
            type: string
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                vendorTrackingNumber:
                  type: string
                  description: >
                    The vendor tracking number associated with the order. (
                    Referece ID)
                codAmount:
                  type: number
                  description: >-
                    The Cash on Delivery (COD) amount includes both the product
                    price and the delivery charge.

                    COD = Product Price + Delivery Charge
                orderDescription:
                  type: string
                  description: Description of the order
                customerName:
                  type: string
                  description: Name of the customer
                landmark:
                  type: string
                  description: 'Example: opposite of park gate'
                primaryMobileNo:
                  type: string
                  description: Primary contact (10 digits)
                secondaryMobileNo:
                  type: string
                  description: Secondary contact (10 digits)
                destinationBranch:
                  type: string
                  description: >-
                    Destination branch <br> *[Get Branches
                    API](/get-branches-20060149e0)*
                destinationCityArea:
                  type: string
                  description: Destination Area
                weight:
                  type: number
                  description: Dimensional weight details of the package ( in KG )
                orderType:
                  type: string
                  default: Regular
                  description: Default `Regular` ( Regular/Exchange/Return )
                instruction:
                  type: string
                  description: Special instructions
                businessAddress:
                  type: string
                  description: >-
                    Optional – only needed if the business has more than one
                    pickup address.
                dimWeight:
                  type: object
                  properties:
                    length:
                      type: number
                    width:
                      type: number
                    height:
                      type: number
                    unit:
                      type: string
                      enum:
                        - Inch
                        - Meter
                        - cm
                  x-apidog-orders:
                    - length
                    - width
                    - height
                    - unit
                log:
                  type: array
                  items:
                    type: object
                    properties:
                      status:
                        type: string
                        description: Status of Order ( Any Text Supported )
                      timestamp:
                        type: string
                        format: date-time
                        description: Date and Time
                    x-apidog-orders:
                      - status
                      - timestamp
                  description: Log of order before creation order
                ref:
                  type: string
                  x-apidog-mock: '{{$lorem.text}}'
                  description: name of your software application
                customerLatitude:
                  type: string
                  description: Customer Location Latitude
                customerLongitude:
                  type: string
                  description: Customer Location Longitude
                express_delivery:
                  type: integer
                  x-apidog-mock: '{{$number.int}}'
                  description: >-
                    Set 1 for Express Delivery, 0 for Regular Delivery. Default:
                    0. (Optional) 
              required:
                - customerName
                - primaryMobileNo
                - destinationBranch
                - codAmount
                - orderDescription
              x-apidog-orders:
                - express_delivery
                - vendorTrackingNumber
                - codAmount
                - orderDescription
                - customerName
                - primaryMobileNo
                - destinationBranch
                - landmark
                - secondaryMobileNo
                - destinationCityArea
                - weight
                - orderType
                - instruction
                - businessAddress
                - dimWeight
                - customerLatitude
                - customerLongitude
                - ref
                - log
            example:
              customerName: Prasant
              primaryMobileNo: '1234567890'
              secondaryMobileNo: '0987654321'
              destinationCityArea: Downtown Town
              landmark: 123 Main St, Suite 100
              destinationBranch: Lalitpur
              codAmount: 200
              orderType: Regular
              orderDescription: A package containing electronics
              instruction: Handle with care
              weight: 1
              businessAddress: Balaju
              customerLatitude: '27.7172'
              customerLongitude: '85.3240'
              ref: apidog.com
      responses:
        '200':
          description: ''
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
                      message:
                        type: string
                      data:
                        type: object
                        properties:
                          delivery_charge:
                            type: integer
                          orderID:
                            type: string
                          status:
                            type: string
                          vendor_tracking_number:
                            type: string
                          tracking_url:
                            type: string
                        required:
                          - delivery_charge
                          - orderID
                          - status
                          - vendor_tracking_number
                          - tracking_url
                        x-apidog-orders:
                          - delivery_charge
                          - orderID
                          - status
                          - vendor_tracking_number
                          - tracking_url
                    required:
                      - status
                      - message
                      - data
                    x-apidog-orders:
                      - status
                      - message
                      - data
                required:
                  - message
                x-apidog-orders:
                  - message
              examples:
                '1':
                  summary: Success
                  value:
                    message:
                      status: success
                      message: Order created successfully.
                      data:
                        delivery_charge: 200
                        orderID: XGAC-17
                        status: Open
                        vendor_tracking_number: XGAC-17
                        tracking_url: https://pickndropnepal.com/tracking/PND-191-598-796
                '2':
                  summary: Success
                  value:
                    success: false
                    error_code: error_code
                    message: <error_message>
                    data: {}
          headers: {}
          x-apidog-name: OK
        '400':
          description: >-
            ### Error Response


            **Status Code:** 400 Bad Request


            | Field       | Type      | Max Length |
            Description                                           |

            |------------|-----------|------------|-------------------------------------------------------|

            | success    | boolean   | 10         | Indicates whether the API
            request was successful.    |

            | message    | string    | 100        | Describes the encountered
            error.                     |

            | error_code | integer   | 5          | Error code associated with
            the encountered error.    |

            | data       | object    | -          | Additional data related to
            the error.                |
          content:
            application/json:
              schema:
                type: object
                properties:
                  success:
                    type: boolean
                  error_code:
                    type: string
                  message:
                    type: string
                  data:
                    type: object
                    properties: {}
                    x-apidog-orders: []
                required:
                  - success
                  - error_code
                  - message
                  - data
                x-apidog-orders:
                  - success
                  - error_code
                  - message
                  - data
          headers: {}
          x-apidog-name: Bad Request
      security: []
      x-apidog-folder: Orders
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-20060151-run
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
